import React, { useState, useEffect } from 'react';
import { 
  Zap, Play, Power, AlertTriangle, RefreshCw, Trash2, Plus, 
  Settings, CheckCircle2, AlertCircle, Clock, ShieldAlert, Cpu, 
  MessageSquare, Send, CheckSquare, Layers, FileText, Database, Heart
} from 'lucide-react';
import NetworkPattern from '../ui/NetworkPattern';

interface Rule {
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

interface Task {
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
}

interface DLQTask {
  id: string;
  task_type: string;
  priority: string;
  payload: string | null;
  error_msg: string | null;
  failed_at: string;
}

interface SystemLog {
  id: number;
  event_name?: string;
  task_id?: string;
  status?: string;
  message?: string;
  payload?: string;
  log_type: 'event' | 'task';
  created_at: string;
}

interface ChannelsStatus {
  whatsapp: { status: string; error: string | null };
  telegram: { status: string; error: string | null };
}

interface Stats {
  pendingTasks: number;
  runningTasks: number;
  dlqTasks: number;
  activeRules: number;
  totalVentas: number;
  cpuLoad: number;
  memoryUsage: number;
}

function getSessionAuthHeaders(json = false): HeadersInit {
  const headers: Record<string, string> = json ? { 'Content-Type': 'application/json' } : {};
  try {
    const session = JSON.parse(localStorage.getItem('hd_session') || '{}');
    const token = session?.token || localStorage.getItem('hd_auth_token');
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {}
  return headers;
}

export default function AutomatixDashboard() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [dlq, setDlq] = useState<DLQTask[]>([]);
  const [logs, setLogs] = useState<SystemLog[]>([]);
  const [stats, setStats] = useState<Stats>({
    pendingTasks: 0,
    runningTasks: 0,
    dlqTasks: 0,
    activeRules: 0,
    totalVentas: 0,
    cpuLoad: 0,
    memoryUsage: 0
  });
  const [channels, setChannels] = useState<ChannelsStatus>({
    whatsapp: { status: 'disconnected', error: null },
    telegram: { status: 'disconnected', error: null }
  });

  const [activeTab, setActiveTab] = useState<'overview' | 'rules' | 'queue' | 'dlq' | 'logs'>('overview');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Rule Form State
  const [showAddRule, setShowAddRule] = useState(false);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleEvent, setNewRuleEvent] = useState('SALE_CREATED');
  const [newRuleField, setNewRuleField] = useState('');
  const [newRuleOp, setNewRuleOp] = useState('equals');
  const [newRuleVal, setNewRuleVal] = useState('');
  const [newRuleAction, setNewRuleAction] = useState('send_whatsapp');
  const [newRulePayload, setNewRulePayload] = useState('');

  // Fetch all dashboard data
  const fetchData = async () => {
    setIsRefreshing(true);
    try {
      const headers = getSessionAuthHeaders();
      
      const [rulesRes, tasksRes, dlqRes, logsRes, statsRes, channelsRes] = await Promise.all([
        fetch('/api/automatix/rules', { headers }),
        fetch('/api/automatix/tasks', { headers }),
        fetch('/api/automatix/dlq', { headers }),
        fetch('/api/automatix/logs?limit=50', { headers }),
        fetch('/api/automatix/stats', { headers }),
        fetch('/api/automatix/channels', { headers })
      ]);

      if (rulesRes.ok) setRules(await rulesRes.json());
      if (tasksRes.ok) setTasks(await tasksRes.json());
      if (dlqRes.ok) setDlq(await dlqRes.json());
      if (logsRes.ok) setLogs(await logsRes.json());
      if (statsRes.ok) setStats(await statsRes.json());
      if (channelsRes.ok) setChannels(await channelsRes.json());

    } catch (err) {
      console.error('Error fetching Automatix+ metrics:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 10000); // refresh stats every 10 seconds
    return () => clearInterval(interval);
  }, []);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleName.trim()) return;

    try {
      const response = await fetch('/api/automatix/rules', {
        method: 'POST',
        headers: getSessionAuthHeaders(true),
        body: JSON.stringify({
          name: newRuleName,
          event: newRuleEvent,
          condition_field: newRuleField || null,
          condition_op: newRuleField ? newRuleOp : null,
          condition_value: newRuleField ? newRuleVal : null,
          action_type: newRuleAction,
          action_payload: newRulePayload || null
        })
      });

      if (response.ok) {
        setNewRuleName('');
        setNewRuleField('');
        setNewRuleVal('');
        setNewRulePayload('');
        setShowAddRule(false);
        fetchData();
      }
    } catch (err) {
      console.error('Failed to create automation rule:', err);
    }
  };

  const handleDeleteRule = async (id: string) => {
    if (!confirm('¿Estás seguro de eliminar esta regla de automatización?')) return;
    try {
      const response = await fetch(`/api/automatix/rules/${id}`, {
        method: 'DELETE',
        headers: getSessionAuthHeaders()
      });
      if (response.ok) fetchData();
    } catch (err) {
      console.error('Error deleting rule:', err);
    }
  };

  const handleToggleRule = async (rule: Rule) => {
    try {
      const response = await fetch(`/api/automatix/rules/${rule.id}`, {
        method: 'PUT',
        headers: getSessionAuthHeaders(true),
        body: JSON.stringify({ active: rule.active === 1 ? 0 : 1 })
      });
      if (response.ok) fetchData();
    } catch (err) {
      console.error('Error toggling rule status:', err);
    }
  };

  const handleRetryDLQTask = async (id: string) => {
    try {
      const response = await fetch(`/api/automatix/dlq/retry/${id}`, {
        method: 'POST',
        headers: getSessionAuthHeaders()
      });
      if (response.ok) fetchData();
    } catch (err) {
      console.error('Error retrying DLQ task:', err);
    }
  };

  const handleDeleteDLQTask = async (id: string) => {
    if (!confirm('¿Estás seguro de descartar este error del DLQ permanentemente?')) return;
    try {
      const response = await fetch(`/api/automatix/dlq/${id}`, {
        method: 'DELETE',
        headers: getSessionAuthHeaders()
      });
      if (response.ok) fetchData();
    } catch (err) {
      console.error('Error deleting DLQ task:', err);
    }
  };

  return (
    <div className="w-full space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500 relative">
      <NetworkPattern opacity={0.06} density={35} color="#FFFFFF" className="z-0" />

      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 relative z-10">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <Zap className="text-cyan-400 w-7 h-7 animate-pulse shadow-[0_0_12px_rgba(6,182,212,0.4)]" />
            <h2 className="text-3xl font-extrabold tracking-tight text-white uppercase">
              Orquestador <span className="text-cyber-electric">Automatix+</span>
            </h2>
            <span className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full">
              Core Engine
            </span>
          </div>
          <p className="text-slate-400 text-xs font-semibold uppercase tracking-[0.25em]">
            Cerebro Autónomo de workflows, eventos en tiempo real, antifraude y colas offline-first
          </p>
        </div>

        <button 
          onClick={fetchData} 
          disabled={isRefreshing}
          className="flex items-center gap-2 bg-[#0A0D14] hover:bg-slate-900 border border-slate-800 hover:border-cyan-500/30 text-slate-400 hover:text-white px-4 py-2 rounded-xl transition-all shadow-md active:scale-95 group font-mono text-xs uppercase"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-cyan-400' : 'group-hover:rotate-180 transition-transform duration-500'}`} />
          Sincronizar Panel
        </button>
      </div>

      {/* Status Bar Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6 relative z-10">
        <StatCard title="Reglas Activas" val={stats.activeRules} desc="Filtros deterministicos" icon={Layers} color="cyan" />
        <StatCard title="Cola de Tareas" val={stats.pendingTasks} desc="En espera / programadas" icon={Clock} color="blue" />
        <StatCard title="Ejecuciones Activas" val={stats.runningTasks} desc="Procesando en segundo plano" icon={Cpu} color="purple" />
        <StatCard 
          title="Dead Letter (DLQ)" 
          val={stats.dlqTasks} 
          desc="Errores pendientes revisión" 
          icon={ShieldAlert} 
          color={stats.dlqTasks > 0 ? 'red' : 'green'} 
          alert={stats.dlqTasks > 0} 
        />
      </div>

      {/* Connection status panels */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 relative z-10">
        <ChannelHealthCard channel="WhatsApp Web Link" status={channels.whatsapp.status} error={channels.whatsapp.error} icon={MessageSquare} color="green" />
        <ChannelHealthCard channel="Telegram Alert Relay" status={channels.telegram.status} error={channels.telegram.error} icon={Send} color="blue" />
      </div>

      {/* Tabs navigation */}
      <div className="flex border-b border-slate-800 relative z-10">
        {(['overview', 'rules', 'queue', 'dlq', 'logs'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-6 py-3 border-b-2 font-black uppercase tracking-wider text-xs transition-all ${
              activeTab === tab 
                ? 'border-cyber-electric text-cyber-electric bg-cyber-electric/5' 
                : 'border-transparent text-slate-400 hover:text-white hover:bg-white/5'
            }`}
          >
            {tab === 'overview' ? 'Resumen' : tab === 'rules' ? 'Reglas Automatización' : tab === 'queue' ? 'Colas Inteligentes' : tab === 'dlq' ? 'Fallas DLQ' : 'Registros Eventos'}
          </button>
        ))}
      </div>

      {/* Tab Panels */}
      <div className="relative z-10 min-h-[400px]">
        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Performance Diagnostics */}
              <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6 relative overflow-hidden lg:col-span-1">
                <div className="absolute top-0 left-0 w-1.5 h-full bg-cyan-500/20"></div>
                <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-6 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-cyan-400" /> Diagnósticos Motor Central
                </h3>
                <div className="space-y-6">
                  <div>
                    <div className="flex justify-between text-xs mb-2">
                      <span className="text-slate-400 font-bold uppercase tracking-wider">Carga CPU Robot</span>
                      <span className="text-cyan-400 font-bold font-mono">{stats.cpuLoad}%</span>
                    </div>
                    <div className="w-full bg-slate-900 h-2 rounded-full overflow-hidden border border-slate-800">
                      <div className="bg-cyan-500 h-full transition-all duration-500" style={{ width: `${stats.cpuLoad}%` }}></div>
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-2">
                      <span className="text-slate-400 font-bold uppercase tracking-wider">Memoria Reservada RAM</span>
                      <span className="text-cyan-400 font-bold font-mono">{stats.memoryUsage}%</span>
                    </div>
                    <div className="w-full bg-slate-900 h-2 rounded-full overflow-hidden border border-slate-800">
                      <div className="bg-cyan-400 h-full transition-all duration-500" style={{ width: `${stats.memoryUsage}%` }}></div>
                    </div>
                  </div>
                  <div className="pt-4 border-t border-slate-800/80 grid grid-cols-2 gap-4 text-center">
                    <div className="bg-[#05070A]/85 p-3 border border-slate-800 rounded-xl">
                      <div className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">Heartbeat</div>
                      <div className="text-xs font-black text-emerald-400 flex items-center justify-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span> Activo
                      </div>
                    </div>
                    <div className="bg-[#05070A]/85 p-3 border border-slate-800 rounded-xl">
                      <div className="text-[9px] font-bold text-slate-500 uppercase tracking-widest mb-1">Auto-Healing</div>
                      <div className="text-xs font-black text-cyan-400 uppercase">On Guard</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Anti-Fraud Banner */}
              <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6 relative overflow-hidden lg:col-span-2 flex flex-col justify-between">
                <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/5 blur-3xl rounded-full"></div>
                <div>
                  <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-3 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-500" /> Blindaje Antifraude Automatizado
                  </h3>
                  <p className="text-xs text-slate-400 leading-relaxed mb-4">
                    Automatix+ corre de manera proactiva validaciones cruzadas cada vez que ingresa una venta o finaliza un escaneo OCR. Detecta automáticamente INE duplicados, CURPs reutilizados, cruces de bases de datos externas e inconsistencias temporales en segundos.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">CURP Scanner</div>
                        <div className="text-xs text-white font-black">Activo y Cruzado</div>
                      </div>
                    </div>
                    <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Dirección Duplicada</div>
                        <div className="text-xs text-white font-black">Escaneo Proactivo</div>
                      </div>
                    </div>
                    <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 flex items-center gap-3">
                      <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Hash de Archivos</div>
                        <div className="text-xs text-white font-black">Detección de Tamper</div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="mt-6 pt-4 border-t border-slate-800/80 flex items-center justify-between text-xs">
                  <span className="text-slate-500 font-bold uppercase tracking-wider">Integración Inteligencia Artificial</span>
                  <span className="text-cyber-electric font-bold uppercase tracking-wider font-mono">Phi-3 / Claude 4.5 Orchestrator</span>
                </div>
              </div>
            </div>

            {/* Quick Activity Logs */}
            <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6">
              <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-4 flex items-center justify-between">
                <span>Últimos Eventos Capturados</span>
                <button onClick={() => setActiveTab('logs')} className="text-cyan-400 hover:text-cyan-300 font-bold text-[10px] tracking-widest uppercase">Ver Todos</button>
              </h3>
              <div className="space-y-3 font-mono">
                {logs.slice(0, 5).map((log, idx) => (
                  <div key={idx} className="p-3 bg-slate-950/80 border border-slate-900 rounded-xl flex items-center justify-between gap-4 text-xs">
                    <div className="flex items-center gap-3">
                      <div className={`w-2 h-2 rounded-full ${
                        log.log_type === 'event' ? 'bg-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.8)]' : 
                        log.status === 'completed' ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]' :
                        log.status === 'failed' ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]' :
                        'bg-yellow-500 shadow-[0_0_8px_rgba(234,179,8,0.8)]'
                      }`}></div>
                      <span className="text-[10px] font-black uppercase text-slate-300 min-w-[120px]">{log.log_type === 'event' ? log.event_name : log.status}</span>
                      <span className="text-slate-400 line-clamp-1">{log.log_type === 'event' ? `Evento de entrada. Payload: ${log.payload}` : log.message}</span>
                    </div>
                    <span className="text-slate-600 text-[10px] font-bold">{new Date(log.created_at).toLocaleTimeString()}</span>
                  </div>
                ))}
                {logs.length === 0 && (
                  <div className="text-center p-8 text-slate-500 font-bold uppercase tracking-wider text-xs">No se han registrado eventos recientemente</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* RULES TAB */}
        {activeTab === 'rules' && (
          <div className="space-y-6">
            <div className="flex justify-between items-center">
              <h3 className="text-white font-extrabold text-sm uppercase tracking-widest">Lista de Triggers Deterministicos</h3>
              <button 
                onClick={() => setShowAddRule(!showAddRule)}
                className="flex items-center gap-2 bg-cyan-500 hover:bg-cyan-400 text-black font-black text-[10px] tracking-widest uppercase px-4 py-2 rounded-xl transition-all shadow-[0_0_15px_rgba(6,182,212,0.3)] active:scale-95"
              >
                <Plus className="w-4 h-4" /> {showAddRule ? 'Cerrar Panel' : 'Crear Regla Visual'}
              </button>
            </div>

            {/* Visual IF-THEN Rule Builder */}
            {showAddRule && (
              <form onSubmit={handleAddRule} className="bg-[#0B0F19] border border-cyan-500/20 rounded-2xl p-6 animate-in slide-in-from-top duration-300 space-y-6">
                <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                  <Plus className="text-cyan-400 w-5 h-5" />
                  <h4 className="text-white font-bold text-xs uppercase tracking-widest">Constructor Visual Trigger (IF-THEN)</h4>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Name */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Nombre de la Automatización</label>
                    <input 
                      type="text" 
                      required
                      placeholder="e.g. Bienvenida WhatsApp"
                      value={newRuleName} 
                      onChange={e => setNewRuleName(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                    />
                  </div>

                  {/* Trigger Event */}
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Disparador del Evento (Event)</label>
                    <select
                      value={newRuleEvent}
                      onChange={e => setNewRuleEvent(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                    >
                      <option value="SALE_CREATED">SALE_CREATED (Venta Creada)</option>
                      <option value="SALE_UPDATED">SALE_UPDATED (Venta Actualizada)</option>
                      <option value="OCR_COMPLETED">OCR_COMPLETED (Documento Escaneado)</option>
                      <option value="FRAUD_DETECTED">FRAUD_DETECTED (Posible Fraude Detectado)</option>
                      <option value="SYNC_FAILED">SYNC_FAILED (Falla de Sincronización)</option>
                    </select>
                  </div>
                </div>

                {/* Conditional Fields (IF) */}
                <div className="bg-slate-950/60 p-5 rounded-2xl border border-slate-900 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-cyan-400 text-xs font-black uppercase tracking-wider">FILTRO DE CONDICIÓN (OPCIONAL)</span>
                    <span className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Ejecutar SIEMPRE si se deja en blanco</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Campo (Field)</label>
                      <input 
                        type="text" 
                        placeholder="e.g. status, curp, renta_mensual"
                        value={newRuleField} 
                        onChange={e => setNewRuleField(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Operador (Operator)</label>
                      <select
                        value={newRuleOp}
                        onChange={e => setNewRuleOp(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                      >
                        <option value="equals">Igual a (equals)</option>
                        <option value="not_equals">Diferente de (not_equals)</option>
                        <option value="contains">Contiene (contains)</option>
                        <option value="not_contains">No contiene (not_contains)</option>
                        <option value="empty">Está vacío (empty)</option>
                        <option value="not_empty">No está vacío (not_empty)</option>
                        <option value="greater_than">Mayor que (greater_than)</option>
                        <option value="less_than">Menor que (less_than)</option>
                      </select>
                    </div>
                    <div className="space-y-2">
                      <label className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Valor Comparador (Value)</label>
                      <input 
                        type="text" 
                        placeholder="e.g. pendiente"
                        value={newRuleVal} 
                        onChange={e => setNewRuleVal(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                      />
                    </div>
                  </div>
                </div>

                {/* Actions (THEN) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 bg-slate-950/60 p-5 rounded-2xl border border-slate-900">
                  <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Acción a Ejecutar (Action)</label>
                    <select
                      value={newRuleAction}
                      onChange={e => setNewRuleAction(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-medium transition-all"
                    >
                      <option value="send_whatsapp">WhatsApp Directo (send_whatsapp)</option>
                      <option value="send_telegram">Alerta Telegram Canal (send_telegram)</option>
                      <option value="create_ticket">Crear Ticket Soporte CRM (create_ticket)</option>
                      <option value="run_anti_fraud">Auditoría Antifraude Integrada (run_anti_fraud)</option>
                      <option value="ocr_validation">Revisar OCR Expediente (ocr_validation)</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Mensaje / Payload Opcional</label>
                    <textarea 
                      placeholder='e.g. {"body": "¡Hola ${eventData.nombres}!"}'
                      value={newRulePayload} 
                      onChange={e => setNewRulePayload(e.target.value)}
                      rows={3}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-3 text-xs text-white outline-none font-mono font-medium transition-all"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-3">
                  <button 
                    type="button" 
                    onClick={() => setShowAddRule(false)}
                    className="px-5 py-2.5 bg-slate-900 border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white rounded-xl text-xs font-bold uppercase transition-all"
                  >
                    Cancelar
                  </button>
                  <button 
                    type="submit"
                    className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-black rounded-xl text-xs font-black uppercase tracking-wider transition-all shadow-[0_0_20px_rgba(6,182,212,0.4)] active:scale-95"
                  >
                    Guardar Trigger
                  </button>
                </div>
              </form>
            )}

            {/* Rules Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {rules.map((rule) => (
                <div key={rule.id} className={`p-6 rounded-2xl border bg-[#0A0D14]/70 relative group transition-all duration-300 ${
                  rule.active === 1 ? 'border-cyan-500/20 hover:border-cyan-500/40 shadow-lg' : 'border-slate-800/80 opacity-60'
                }`}>
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h4 className="text-white font-extrabold text-base mb-1 group-hover:text-cyan-400 transition-colors">{rule.name}</h4>
                      <div className="flex items-center gap-2">
                        <span className="text-[9px] font-black uppercase tracking-widest text-cyan-400 bg-cyan-500/10 border border-cyan-500/20 px-2 py-0.5 rounded-md">
                          {rule.event}
                        </span>
                      </div>
                    </div>
                    
                    <div className="flex items-center gap-3">
                      <button 
                        onClick={() => handleToggleRule(rule)}
                        className={`text-[9px] font-black uppercase tracking-widest px-2.5 py-1 rounded-lg border transition-all ${
                          rule.active === 1 
                            ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' 
                            : 'bg-slate-800 text-slate-500 border-slate-700'
                        }`}
                      >
                        {rule.active === 1 ? 'Activo' : 'Pausado'}
                      </button>
                      
                      <button 
                        onClick={() => handleDeleteRule(rule.id)}
                        className="text-slate-500 hover:text-rose-500 p-1 rounded transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3 pt-3 border-t border-slate-800/80 font-mono text-xs">
                    <div className="flex items-start gap-2">
                      <span className="text-slate-500 font-bold uppercase min-w-[70px]">SI (IF):</span>
                      {rule.condition_field ? (
                        <span className="text-slate-300">
                          <code>{rule.condition_field}</code> <span className="text-cyan-400">{rule.condition_op}</span> <code>{rule.condition_value}</code>
                        </span>
                      ) : (
                        <span className="text-slate-500 italic">Ejecutar incondicionalmente</span>
                      )}
                    </div>

                    <div className="flex items-start gap-2">
                      <span className="text-slate-500 font-bold uppercase min-w-[70px]">ENTONCES:</span>
                      <span className="text-cyan-400 font-black">{rule.action_type}</span>
                    </div>

                    {rule.action_payload && (
                      <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-900/60 max-h-[80px] overflow-y-auto text-[10px] text-slate-400 leading-normal">
                        {rule.action_payload}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {rules.length === 0 && (
                <div className="col-span-2 text-center p-12 bg-[#0A0D14]/40 border border-slate-800 border-dashed rounded-2xl text-slate-500 text-sm font-bold uppercase tracking-wider">
                  No hay reglas de automatización configuradas. ¡Crea una ahora!
                </div>
              )}
            </div>
          </div>
        )}

        {/* QUEUE TAB */}
        {activeTab === 'queue' && (
          <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6 relative overflow-hidden">
            <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-6 flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" /> Cola de Tareas en Ejecución
            </h3>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 font-black uppercase tracking-wider">
                    <th className="pb-3 pr-4">ID Tarea</th>
                    <th className="pb-3 px-4">Acción / Tipo</th>
                    <th className="pb-3 px-4">Prioridad</th>
                    <th className="pb-3 px-4">Estado</th>
                    <th className="pb-3 px-4">Ejecutar At</th>
                    <th className="pb-3 px-4 text-center">Intentos</th>
                    <th className="pb-3 pl-4">Error Reciente</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {tasks.map((task) => (
                    <tr key={task.id} className="border-b border-slate-900/80 hover:bg-slate-900/10 transition-colors">
                      <td className="py-4 pr-4 text-slate-500 text-[10px]">{task.id.slice(0, 8)}...</td>
                      <td className="py-4 px-4 text-white font-black">{task.task_type}</td>
                      <td className="py-4 px-4">
                        <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border ${
                          task.priority === 'CRITICAL' ? 'bg-rose-500/10 text-rose-500 border-rose-500/20 shadow-[0_0_10px_rgba(244,63,94,0.1)]' :
                          task.priority === 'HIGH' ? 'bg-amber-500/10 text-amber-500 border-amber-500/20' :
                          task.priority === 'NORMAL' ? 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20' :
                          'bg-slate-800 text-slate-500 border-slate-700'
                        }`}>
                          {task.priority}
                        </span>
                      </td>
                      <td className="py-4 px-4">
                        <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest ${
                          task.status === 'completed' ? 'bg-emerald-500/10 text-emerald-400' :
                          task.status === 'running' ? 'bg-purple-500/10 text-purple-400 animate-pulse' :
                          task.status === 'failed' ? 'bg-rose-500/10 text-rose-500 animate-shake' :
                          'bg-yellow-500/10 text-yellow-400'
                        }`}>
                          {task.status}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-slate-400 text-[10px]">{new Date(task.execute_at).toLocaleString()}</td>
                      <td className="py-4 px-4 text-center text-slate-300 font-bold">{task.retries} / {task.max_retries}</td>
                      <td className="py-4 pl-4 text-rose-400 text-[10px] italic max-w-xs truncate" title={task.error_msg || ''}>
                        {task.error_msg || '-'}
                      </td>
                    </tr>
                  ))}

                  {tasks.length === 0 && (
                    <tr>
                      <td colSpan={7} className="text-center py-10 text-slate-500 font-bold uppercase tracking-wider text-xs">
                        La cola de procesamiento inteligente está vacía
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* DLQ TAB */}
        {activeTab === 'dlq' && (
          <div className="space-y-6">
            <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6">
              <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-3 flex items-center gap-2">
                <ShieldAlert className="text-rose-500 w-5 h-5" /> Bóveda de Errores Críticos (Dead Letter Queue)
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed mb-6">
                Cuando una tarea falla repetidamente y supera su límite máximo de intentos (backoff exponential), Automatix+ la mueve a la DLQ. Aquí se almacenan errores de APIs caídas, fallas críticas de red, payloads malformados y reintentos fallidos de WhatsApp/Telegram para su auditoría manual.
              </p>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 font-black uppercase tracking-wider">
                      <th className="pb-3 pr-4">ID Tarea</th>
                      <th className="pb-3 px-4">Acción / Canal</th>
                      <th className="pb-3 px-4">Prioridad</th>
                      <th className="pb-3 px-4">Fecha Falla</th>
                      <th className="pb-3 px-4">Mensaje de Falla Crítica</th>
                      <th className="pb-3 pl-4 text-right">Acciones Manuales</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {dlq.map((task) => (
                      <tr key={task.id} className="border-b border-slate-900/80 hover:bg-slate-900/10 transition-colors">
                        <td className="py-4 pr-4 text-slate-500 text-[10px]">{task.id.slice(0, 8)}...</td>
                        <td className="py-4 px-4 text-white font-black">{task.task_type}</td>
                        <td className="py-4 px-4">
                          <span className="bg-rose-500/10 text-rose-500 border border-rose-500/20 px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest">
                            {task.priority}
                          </span>
                        </td>
                        <td className="py-4 px-4 text-slate-400 text-[10px]">{new Date(task.failed_at).toLocaleString()}</td>
                        <td className="py-4 px-4 text-rose-400 font-bold max-w-sm truncate" title={task.error_msg || ''}>
                          {task.error_msg}
                        </td>
                        <td className="py-4 pl-4 text-right flex items-center justify-end gap-2">
                          <button 
                            onClick={() => handleRetryDLQTask(task.id)}
                            className="bg-cyan-500 hover:bg-cyan-400 text-black font-black text-[9px] uppercase tracking-widest px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all active:scale-95"
                          >
                            <RefreshCw className="w-3 h-3" /> Reintentar
                          </button>
                          <button 
                            onClick={() => handleDeleteDLQTask(task.id)}
                            className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 font-black text-[9px] uppercase tracking-widest px-3 py-1.5 rounded-lg flex items-center gap-1 transition-all"
                          >
                            <Trash2 className="w-3 h-3" /> Descartar
                          </button>
                        </td>
                      </tr>
                    ))}

                    {dlq.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center py-12 text-slate-500 font-bold uppercase tracking-wider text-xs">
                          ✅ ¡Bóveda limpia! No hay fallas críticas en la Dead Letter Queue.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* LOGS TAB */}
        {activeTab === 'logs' && (
          <div className="bg-[#0A0D14]/70 border border-slate-800/80 rounded-2xl p-6">
            <h3 className="text-white font-extrabold text-sm uppercase tracking-widest mb-6 flex items-center gap-2">
              <Database className="w-4 h-4 text-cyan-400" /> Historial de Logs y Disparadores
            </h3>
            
            <div className="space-y-3 font-mono text-xs max-h-[500px] overflow-y-auto pr-2">
              {logs.map((log, idx) => (
                <div key={idx} className="p-3 bg-slate-950/80 border border-slate-900 hover:border-slate-800 rounded-xl flex items-start justify-between gap-4 transition-all">
                  <div className="flex items-start gap-3">
                    <div className={`w-2 h-2 mt-1.5 rounded-full flex-shrink-0 ${
                      log.log_type === 'event' ? 'bg-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.8)]' : 
                      log.status === 'completed' ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]' :
                      log.status === 'failed' ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]' :
                      'bg-yellow-500 shadow-[0_0_8px_rgba(234,179,8,0.8)]'
                    }`}></div>
                    <div>
                      <div className="flex items-center gap-3 mb-1">
                        <span className="text-[10px] font-black uppercase text-white tracking-widest">{log.log_type === 'event' ? log.event_name : `TASK_${log.status.toUpperCase()}`}</span>
                        <span className="text-slate-600 text-[9px] font-bold">{new Date(log.created_at).toLocaleString()}</span>
                      </div>
                      <p className="text-slate-400 leading-normal">{log.log_type === 'event' ? `Disparo local de evento de entrada. Payload: ${log.payload}` : log.message}</p>
                    </div>
                  </div>
                </div>
              ))}

              {logs.length === 0 && (
                <div className="text-center py-12 text-slate-500 font-bold uppercase tracking-wider text-xs">
                  No hay logs en el historial del orquestador.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Subcomponents helper
function StatCard({ title, val, desc, icon: Icon, color, alert = false }: any) {
  return (
    <div className={`p-6 rounded-2xl border bg-[#0A0D14]/80 backdrop-blur-md relative group transition-all duration-300 ${
      alert ? 'border-rose-500/30 shadow-[0_0_20px_rgba(244,63,94,0.15)] animate-pulse' : 'border-slate-800/80 hover:border-slate-700'
    }`}>
      <div className="absolute top-0 right-0 w-20 h-20 bg-slate-900/10 blur-xl rounded-full"></div>
      <div className="flex justify-between items-center mb-4 relative z-10">
        <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{title}</span>
        <div className={`p-2.5 rounded-xl bg-slate-950 border ${
          color === 'cyan' ? 'border-cyan-500/20 text-cyan-400' :
          color === 'blue' ? 'border-blue-500/20 text-blue-400' :
          color === 'purple' ? 'border-purple-500/20 text-purple-400' :
          color === 'red' ? 'border-rose-500/20 text-rose-500' :
          'border-emerald-500/20 text-emerald-400'
        }`}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <div className="relative z-10">
        <h4 className="text-3xl font-extrabold text-white mb-1 font-mono tracking-tight">{val}</h4>
        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider leading-relaxed">{desc}</p>
      </div>
    </div>
  );
}

function ChannelHealthCard({ channel, status, error, icon: Icon, color }: any) {
  const isOnline = status === 'connected' || status === 'polling';
  return (
    <div className="p-5 rounded-2xl border border-slate-800/80 bg-[#0A0D14]/50 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <div className={`p-3 rounded-xl bg-slate-950 border ${
          isOnline ? 'border-emerald-500/30 text-emerald-400' : 'border-rose-500/20 text-rose-500'
        }`}>
          <Icon className="w-5 h-5" />
        </div>
        <div>
          <h4 className="text-white font-extrabold text-xs uppercase tracking-widest mb-1">{channel}</h4>
          {error ? (
            <p className="text-rose-400 text-[10px] font-medium max-w-xs truncate italic" title={error}>{error}</p>
          ) : (
            <p className="text-slate-500 text-[9px] font-bold uppercase tracking-wider">Monitoreado por Autorecovery</p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className={`w-2.5 h-2.5 rounded-full ${
          isOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)]' : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] animate-pulse'
        }`}></span>
        <span className="text-[10px] font-black uppercase tracking-widest text-slate-300">
          {status === 'polling' ? 'Polleo Activo' : status === 'connected' ? 'Conectado' : 'Sin Conexión'}
        </span>
      </div>
    </div>
  );
}
