import { randomUUID } from "crypto";
import db, { AutomatixDb, Ventas, Tickets, Settings, AuditLog } from "./db";
import { sendWhatsAppMessage, getWhatsAppStatus } from "./whatsapp";
import { sendTelegramMessage, getTelegramStatus, initTelegram } from "./telegram";

// Interface definitions
export interface AutomationRule {
  id: string;
  name: string;
  event: string;
  condition_field: string | null;
  condition_op: string | null;
  condition_value: string | null;
  action_type: string;
  action_payload: string | null;
  active: number;
  created_at: string;
}

export interface ScheduledTask {
  id: string;
  task_type: string;
  priority: 'CRITICAL' | 'HIGH' | 'NORMAL' | 'LOW' | 'BACKGROUND';
  status: 'pending' | 'running' | 'completed' | 'failed';
  execute_at: string;
  payload: string | null;
  retries: number;
  max_retries: number;
  error_msg: string | null;
  created_at: string;
  updated_at: string;
}

type EventCallback = (data: any) => Promise<void> | void;

class AutomatixEngine {
  private static instance: AutomatixEngine;
  private subscribers: Map<string, Set<EventCallback>> = new Map();
  private intervalId: NodeJS.Timeout | null = null;
  private monitorIntervalId: NodeJS.Timeout | null = null;

  private constructor() {}

  public static getInstance(): AutomatixEngine {
    if (!AutomatixEngine.instance) {
      AutomatixEngine.instance = new AutomatixEngine();
    }
    return AutomatixEngine.instance;
  }

  /**
   * Starts the background queue runner and self-healing monitor
   */
  public start() {
    if (this.intervalId) return;

    console.log('[Automatix+] 🧠 Iniciando cerebro de automatización...');
    
    // Seed default rules if empty
    this.seedDefaultRules();

    // Start background queue loop (runs every 10 seconds)
    this.intervalId = setInterval(() => this.processQueue(), 10000);

    // Start self-healing channel monitor (runs every 30 seconds)
    this.monitorIntervalId = setInterval(() => this.runSelfHealingChecks(), 30000);

    // Register internal system subscribers
    this.registerInternalSubscribers();
  }

  /**
   * Stops the background loops
   */
  public stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.monitorIntervalId) {
      clearInterval(this.monitorIntervalId);
      this.monitorIntervalId = null;
    }
    console.log('[Automatix+] 🛑 Cerebro de automatización detenido.');
  }

  /**
   * Subscribes to a specific local event
   */
  public subscribe(event: string, callback: EventCallback) {
    if (!this.subscribers.has(event)) {
      this.subscribers.set(event, new Set());
    }
    this.subscribers.get(event)!.add(callback);
  }

  /**
   * Unsubscribes from a specific local event
   */
  public unsubscribe(event: string, callback: EventCallback) {
    if (this.subscribers.has(event)) {
      this.subscribers.get(event)!.delete(callback);
    }
  }

  /**
   * Dispatches an event locally, saves it to event logs,
   * evaluates trigger rules, and runs subscriber callbacks.
   */
  public async dispatchEvent(event: string, data: any) {
    try {
      // 1. Log event in DB
      AutomatixDb.logEvent(event, data);

      // 2. Evaluate automation rules matching this event
      const rules = AutomatixDb.getRules() as AutomationRule[];
      const matchingRules = rules.filter(r => r.event === event);

      for (const rule of matchingRules) {
        if (this.evaluateRuleCondition(data, rule)) {
          console.log(`[Automatix+] Rule "${rule.name}" triggered by event "${event}"`);
          
          // Create workflow run
          const workflowRunId = randomUUID();
          const ruleId = rule.id;
          AutomatixDb.createWorkflowRun({
            id: workflowRunId,
            rule_id: ruleId,
            event_id: data.id || data.folio || 'system',
            status: 'running',
            details: `Rule "${rule.name}" matched condition.`
          });

          // Determine priority based on action or trigger
          let priority: ScheduledTask['priority'] = 'NORMAL';
          if (event === 'FRAUD_DETECTED' || rule.action_type === 'run_anti_fraud') {
            priority = 'CRITICAL';
          } else if (rule.action_type === 'send_telegram') {
            priority = 'HIGH';
          }

          // Parse or stringify action payload
          let taskPayload = rule.action_payload || '{}';
          try {
            const parsed = typeof taskPayload === 'string' ? JSON.parse(taskPayload) : taskPayload;
            taskPayload = JSON.stringify({
              ...parsed,
              ruleId,
              workflowRunId,
              eventData: data
            });
          } catch {
            taskPayload = JSON.stringify({
              ruleId,
              workflowRunId,
              eventData: data
            });
          }

          // Schedule task
          const taskId = randomUUID();
          AutomatixDb.createTask({
            id: taskId,
            task_type: rule.action_type,
            priority,
            payload: taskPayload,
            max_retries: 5,
            execute_at: new Date().toISOString()
          });

          AutomatixDb.logTask(taskId, 'scheduled', `Scheduled task of type "${rule.action_type}" via workflow.`);
        }
      }

      // 3. Dispatch to code subscribers
      if (this.subscribers.has(event)) {
        const callbacks = this.subscribers.get(event)!;
        for (const cb of callbacks) {
          try {
            await cb(data);
          } catch (err: any) {
            console.error(`[Automatix+] Subscriber error on event "${event}":`, err.message);
          }
        }
      }
    } catch (err: any) {
      console.error(`[Automatix+] Event dispatch failure:`, err.message);
    }
  }

  /**
   * Core conditional engine. Evaluates IF-THEN rules
   */
  private evaluateRuleCondition(record: any, rule: AutomationRule): boolean {
    if (!rule.condition_field || !rule.condition_op) {
      // Unconditional trigger
      return true;
    }

    const field = rule.condition_field;
    const op = rule.condition_op;
    const ruleValue = rule.condition_value || '';
    
    // Resolve nested fields if they are like `metadata.someKey`
    let val: any = record;
    if (field.includes('.')) {
      const parts = field.split('.');
      for (const p of parts) {
        val = val?.[p];
      }
    } else {
      val = record?.[field];
    }

    const recordValueStr = val === undefined || val === null ? '' : String(val).trim();
    const ruleValueStr = String(ruleValue).trim();

    switch (op) {
      case 'equals':
        return recordValueStr.toLowerCase() === ruleValueStr.toLowerCase();
      case 'not_equals':
        return recordValueStr.toLowerCase() !== ruleValueStr.toLowerCase();
      case 'contains':
        return recordValueStr.toLowerCase().includes(ruleValueStr.toLowerCase());
      case 'not_contains':
        return !recordValueStr.toLowerCase().includes(ruleValueStr.toLowerCase());
      case 'empty':
        return recordValueStr === '';
      case 'not_empty':
        return recordValueStr !== '';
      case 'greater_than':
        return Number(recordValueStr) > Number(ruleValueStr);
      case 'less_than':
        return Number(recordValueStr) < Number(ruleValueStr);
      default:
        return false;
    }
  }

  /**
   * Pulls and executes scheduled tasks using database priority
   */
  private async processQueue() {
    try {
      const pendingTasks = AutomatixDb.getPendingTasks() as ScheduledTask[];
      if (pendingTasks.length === 0) return;

      console.log(`[Automatix+] 📬 Procesando ${pendingTasks.length} tarea(s) en cola...`);

      for (const task of pendingTasks) {
        // Mark task as running to prevent duplicate processing
        AutomatixDb.updateTask(task.id, { status: 'running' });
        AutomatixDb.logTask(task.id, 'running', `Running task of type "${task.task_type}" (priority: ${task.priority}).`);

        try {
          const payload = JSON.parse(task.payload || '{}');
          const workflowRunId = payload.workflowRunId;

          // Execute action logic
          const result = await this.executeAction(task.task_type, payload);

          // Success: Update database
          AutomatixDb.updateTask(task.id, { status: 'completed', error_msg: null });
          AutomatixDb.logTask(task.id, 'completed', `Task executed successfully: ${result.message}`);

          if (workflowRunId) {
            AutomatixDb.updateWorkflowRun(workflowRunId, 'completed', `Completed action: ${result.message}`);
          }
        } catch (err: any) {
          console.error(`[Automatix+] Task execution failure (ID: ${task.id}):`, err.message);
          
          // Failure: Trigger retry logic
          await this.handleTaskFailure(task, err.message);
        }
      }
    } catch (err: any) {
      console.error('[Automatix+] Queue processing loop error:', err.message);
    }
  }

  /**
   * Action Executors Router
   */
  private async executeAction(type: string, payload: any): Promise<{ success: boolean; message: string }> {
    const eventData = payload.eventData || {};
    const recipient = payload.recipient || eventData.telefono || eventData.telefono_titular || '';
    const body = payload.body || '';

    switch (type) {
      case 'send_whatsapp': {
        if (!recipient) throw new Error('WhatsApp action failed: missing recipient phone.');
        let message = body;
        if (!message) {
          message = `Hola ${eventData.nombres || 'Cliente'}, bienvenido a Heavenly Dreams CRM. Tu solicitud con folio ${eventData.folio || 'N/A'} está siendo procesada de forma automatizada por nuestro motor central.`;
        }
        
        console.log(`[Automatix+] Enviando WhatsApp a ${recipient}...`);
        const res = await sendWhatsAppMessage(recipient, message);
        return { success: true, message: `WhatsApp enviado a ${recipient} (ID: ${res.id})` };
      }

      case 'send_telegram': {
        // Fetch saved admin chatId or use payload recipient
        const targetChatId = payload.chatId || Settings.get('telegram_admin_chat_id');
        if (!targetChatId) throw new Error('Telegram action failed: missing admin chatId key.');
        
        let message = body;
        if (!message) {
          message = `<b>🚨 ALERTA AUTOMATIX+</b>\n\nNotificación del sistema:\nEvento: <code>${eventData.event || 'System Trigger'}</code>\nFolio: <code>${eventData.folio || 'N/A'}</code>\nDetalle: ${eventData.detalle || 'Surgió un evento administrativo relevante.'}`;
        }

        console.log(`[Automatix+] Enviando Telegram a ChatId ${targetChatId}...`);
        await sendTelegramMessage(String(targetChatId), message);
        return { success: true, message: `Alerta Telegram enviada a ChatId ${targetChatId}` };
      }

      case 'create_ticket': {
        const ticketId = randomUUID();
        const title = payload.title || `Tarea Automática: ${eventData.folio || 'Sin Folio'}`;
        const desc = payload.description || `Creado por Automatix+ tras evento: ${eventData.event || 'Trigger'}. Detalle: ${JSON.stringify(eventData)}`;
        const priority = payload.priority || 'media';
        const category = payload.category || 'soporte';

        Tickets.create({
          id: ticketId,
          titulo: title,
          descripcion: desc,
          status: 'abierto',
          prioridad: priority,
          asesor_id: eventData.asesor_id || 'agente_telegram',
          categoria: category
        });

        return { success: true, message: `Ticket de soporte automático creado: ${title} (ID: ${ticketId})` };
      }

      case 'run_anti_fraud': {
        if (!eventData.id) throw new Error('Anti-fraud failed: missing sale ID.');
        const scanResult = await this.runAntiFraudScan(eventData.id);
        
        if (scanResult.fraudScore >= 50) {
          // Dispatch high-priority trigger
          await this.dispatchEvent('FRAUD_DETECTED', {
            id: eventData.id,
            folio: eventData.folio,
            nombres: eventData.nombres,
            apellidos: eventData.apellidos,
            fraudScore: scanResult.fraudScore,
            reasons: scanResult.reasons
          });
          return { success: true, message: `Anti-fraud: Fraud detected! Score: ${scanResult.fraudScore}. Reasons: ${scanResult.reasons.join(', ')}` };
        }
        
        return { success: true, message: `Anti-fraud check complete. Clean! Score: ${scanResult.fraudScore}` };
      }

      case 'ocr_validation': {
        return { success: true, message: 'OCR document check simulated and validated.' };
      }

      default:
        throw new Error(`Acción desconocida no soportada: "${type}"`);
    }
  }

  /**
   * Anti-Fraud Analyzer: Cross-references fields to detect duplication or tampering.
   */
  public async runAntiFraudScan(saleId: string): Promise<{ fraudScore: number; reasons: string[] }> {
    const sale = Ventas.getById(saleId) as any;
    if (!sale) return { fraudScore: 0, reasons: ['Sale not found'] };

    let fraudScore = 0;
    const reasons: string[] = [];

    // Rule 1: Duplicate CURP check
    if (sale.curp) {
      const dups = db.prepare('SELECT id, folio, nombres FROM ventas WHERE curp=? AND id!=?').all(sale.curp, saleId) as any[];
      if (dups.length > 0) {
        fraudScore += 60;
        reasons.push(`CURP duplicado en otro Folio (${dups[0].folio})`);
      }
    }

    // Rule 2: Duplicate Address check with different names
    if (sale.calle && sale.numero_exterior) {
      const matchAddr = db.prepare(`
        SELECT id, folio, nombres, apellidos FROM ventas 
        WHERE calle=? AND numero_exterior=? AND id!=? AND (nombres!=? OR apellidos!=?)
      `).all(sale.calle, sale.numero_exterior, saleId, sale.nombres || '', sale.apellidos || '') as any[];

      if (matchAddr.length > 0) {
        fraudScore += 40;
        reasons.push(`Misma dirección reportada por otro cliente (${matchAddr[0].nombres} ${matchAddr[0].apellidos}, Folio: ${matchAddr[0].folio})`);
      }
    }

    // Rule 3: Image duplication check (simplistic content comparison using path name hashes)
    if (sale.ine_pdf) {
      const dups = db.prepare('SELECT id, folio FROM ventas WHERE ine_pdf=? AND id!=? AND ine_pdf IS NOT NULL').all(sale.ine_pdf, saleId) as any[];
      if (dups.length > 0) {
        fraudScore += 50;
        reasons.push(`El archivo INE ya fue utilizado en otra venta (Folio: ${dups[0].folio})`);
      }
    }

    // Rule 4: Suspicious temporal frequency (same advisor creating many sales within minutes)
    if (sale.asesor_id) {
      const recentCount = (db.prepare(`
        SELECT COUNT(*) as c FROM ventas 
        WHERE asesor_id=? AND created_at > datetime('now', '-10 minutes') AND id!=?
      `).get(sale.asesor_id, saleId) as any).c;

      if (recentCount >= 3) {
        fraudScore += 30;
        reasons.push(`Frecuencia de ventas sospechosa para el asesor (3+ ventas en 10 min)`);
      }
    }

    return { fraudScore, reasons };
  }

  /**
   * Handle task failure with exponential backoff and DLQ routing
   */
  private async handleTaskFailure(task: ScheduledTask, errorMsg: string) {
    const nextRetry = task.retries + 1;
    const maxRetries = task.max_retries;

    if (nextRetry >= maxRetries) {
      // Max retries exceeded: Route to Dead Letter Queue (DLQ)
      console.warn(`[Automatix+] ☠️ Tarea ${task.id} falló definitivamente tras ${nextRetry} intentos. Movida a DLQ.`);

      // Add to DLQ in database
      AutomatixDb.addToDLQ({
        id: task.id,
        task_type: task.task_type,
        priority: task.priority,
        payload: task.payload,
        error_msg: errorMsg
      });

      // Delete from active scheduled tasks
      AutomatixDb.deleteTask(task.id);
      
      // Update workflow status if applicable
      try {
        const payload = JSON.parse(task.payload || '{}');
        if (payload.workflowRunId) {
          AutomatixDb.updateWorkflowRun(payload.workflowRunId, 'failed', `Falla definitiva: ${errorMsg}`);
        }
      } catch {}
    } else {
      // Exponential backoff: calculate next run time
      // 1 min, 5 min, 15 min, 1 hr, 24 hr... Let's do: 2^retry * 60 seconds
      const backoffSecs = Math.pow(2, nextRetry) * 60;
      const nextRun = new Date(Date.now() + backoffSecs * 1000).toISOString();

      AutomatixDb.updateTask(task.id, {
        status: 'pending',
        retries: nextRetry,
        execute_at: nextRun,
        error_msg: errorMsg
      });

      AutomatixDb.logRetry({
        task_id: task.id,
        attempt: nextRetry,
        error_msg: errorMsg,
        scheduled_retry_at: nextRun
      });

      AutomatixDb.logTask(task.id, 'pending', `Retrying task in ${backoffSecs} seconds (Attempt ${nextRetry}/${maxRetries}). Error: ${errorMsg}`);
    }
  }

  /**
   * Channel Monitor: Self-healing reconnect bot loops
   */
  private async runSelfHealingChecks() {
    try {
      // Check Telegram Bot
      const tg = getTelegramStatus();
      const savedTgToken = Settings.get('telegram_bot_token');
      if (savedTgToken && (tg.status === 'disconnected' || tg.status === 'error')) {
        console.warn(`[Automatix+] 🛠️ Detectada caída en canal Telegram. Ejecutando autoreconexión...`);
        
        const res = await initTelegram(savedTgToken);
        if (res.ok) {
          console.log(`[Automatix+] ✅ Autoreconexión Telegram completada exitosamente.`);
          
          AuditLog.insert({
            accion: 'SYSTEM_AUTORECOVERY',
            entidad: 'telegram',
            entidad_id: 'bot',
            user_id: 'agente_telegram',
            user_nombre: 'Automatix+',
            detalle: 'Autoreconexión de bot de Telegram exitosa tras caída.'
          });
        } else {
          console.error(`[Automatix+] Falla en autoreconexión Telegram:`, res.error);
        }
      }

      // Check WhatsApp Web
      const wa = getWhatsAppStatus();
      if (wa.status === 'disconnected' && wa.error) {
        console.warn(`[Automatix+] ⚠️ WhatsApp desconectado por error: ${wa.error}`);
        // Log event for dashboard tracking
        this.dispatchEvent('SYNC_FAILED', {
          id: 'whatsapp_bot',
          folio: 'SYSTEM',
          detalle: `WhatsApp desconectado: ${wa.error}`
        });
      }
    } catch (err: any) {
      console.error('[Automatix+] Self-healing healthcheck error:', err.message);
    }
  }

  /**
   * Internal subscribers for critical events
   */
  private registerInternalSubscribers() {
    // Subscriber to handle sales and trigger immediate anti-fraud check if rule doesn't exist
    this.subscribe('SALE_CREATED', async (data) => {
      console.log(`[Automatix+] Internal dispatch: Venta creada Folio ${data.folio}`);
    });

    this.subscribe('FRAUD_DETECTED', async (data) => {
      console.warn(`[Automatix+] 🚨 ¡Fraude detectado! Folio: ${data.folio}, Score: ${data.fraudScore}, Motivos: ${data.reasons.join(', ')}`);
      
      // Auto-log into Audit logs
      AuditLog.insert({
        accion: 'FRAUD_ALERT',
        entidad: 'ventas',
        entidad_id: data.id,
        user_id: 'agente_fraud',
        user_nombre: 'Automatix+ (Fraud Agent)',
        detalle: `CRITICAL! Fraud Score: ${data.fraudScore}%. Reasons: ${data.reasons.join(', ')}`
      });
    });
  }

  /**
   * Seed default enterprise triggers
   */
  private seedDefaultRules() {
    try {
      const existing = AutomatixDb.getAllRules() as AutomationRule[];
      if (existing.length > 0) return;

      console.log('[Automatix+] 🧬 Sembrando reglas baseline de automatización...');

      // Rule 1: Auto anti-fraud check when sale is created
      AutomatixDb.createRule({
        id: 'rule_auto_fraud_check',
        name: 'Verificación Antifraude Automática',
        event: 'SALE_CREATED',
        action_type: 'run_anti_fraud',
        active: 1
      });

      // Rule 2: Alert supervisor on Telegram if fraud is detected
      AutomatixDb.createRule({
        id: 'rule_fraud_alert_supervisor',
        name: 'Alerta de Fraude a Supervisor',
        event: 'FRAUD_DETECTED',
        condition_field: 'fraudScore',
        condition_op: 'greater_than',
        condition_value: '49',
        action_type: 'send_telegram',
        action_payload: JSON.stringify({
          body: '<b>⚠️ CRÍTICO: DETECTADO POSIBLE FRAUDE</b>\n\nSe ha detectado una venta de alto riesgo:\nFolio: <code>${eventData.folio}</code>\nCliente: <code>${eventData.nombres} ${eventData.apellidos}</code>\nNivel de riesgo: <b>${eventData.fraudScore}%</b>\nMotivos:\n<i>${eventData.reasons}</i>\n\nPor favor, audite esta venta en el panel administrativo de inmediato.'
        }),
        active: 1
      });

      // Rule 3: Auto-welcome WhatsApp
      AutomatixDb.createRule({
        id: 'rule_welcome_whatsapp',
        name: 'WhatsApp de Bienvenida Automático',
        event: 'SALE_CREATED',
        condition_field: 'telefono',
        condition_op: 'not_empty',
        condition_value: '',
        action_type: 'send_whatsapp',
        action_payload: JSON.stringify({
          body: '¡Hola ${eventData.nombres}! Te damos la bienvenida a Heavenly Dreams. Tu expediente ha sido cargado con éxito en el sistema. Pronto un instalador se pondrá en contacto contigo.'
        }),
        active: 1
      });

      console.log('[Automatix+] 🚀 Reglas baseline sembradas.');
    } catch (err: any) {
      console.error('[Automatix+] Error sembrando reglas:', err.message);
    }
  }
}

export const Automatix = AutomatixEngine.getInstance();
