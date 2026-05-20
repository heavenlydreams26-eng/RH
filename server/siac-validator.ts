import { randomUUID } from 'crypto';
import db, { Ventas, SiacRecords, ValidationRequests } from './db.js';

// Distancia de Levenshtein para medir similitud de cadenas
function getLevenshteinDistance(a: string, b: string): number {
  const tmp: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    tmp[i] = [i];
  }
  for (let j = 0; j <= b.length; j++) {
    tmp[0][j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      tmp[i][j] = Math.min(
        tmp[i - 1][j] + 1, // deletion
        tmp[i][j - 1] + 1, // insertion
        tmp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1) // substitution
      );
    }
  }
  return tmp[a.length][b.length];
}

function getSimilarity(a: string, b: string): number {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  const distance = getLevenshteinDistance(cleanA, cleanB);
  const maxLength = Math.max(cleanA.length, cleanB.length);
  if (maxLength === 0) return 1.0;
  return 1.0 - distance / maxLength;
}

// Verifica si partes del nombre del cliente coinciden con el prefijo del correo
function checkNameInEmail(fullName: string, email: string): boolean {
  if (!fullName || !email) return false;
  const prefix = email.split('@')[0].toLowerCase();
  const nameParts = fullName.toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(p => p.length > 2);
  if (nameParts.length === 0) return false;
  
  let matches = 0;
  for (const part of nameParts) {
    if (prefix.includes(part)) {
      matches++;
    }
  }
  return matches >= Math.min(2, nameParts.length) || (nameParts.length === 1 && prefix.includes(nameParts[0]));
}

export interface SiacValidationResult {
  status: 'validado' | 'riesgo';
  score: number; // 0 - 100
  discrepancias: string[];
  detalles: {
    folio: string;
    telefonoCoincide: boolean;
    planCoincide: boolean;
    emailCoincide: boolean;
    nombreCoincideConEmail: boolean;
    estatusSiac: string | null;
    estatusPisa: string | null;
  };
}

/**
 * Valida de forma inteligente los datos de una venta con los registros internos de SIAC.
 */
export async function validateSaleWithSiac(saleId: string): Promise<SiacValidationResult> {
  const venta = Ventas.getById(saleId) as any;
  if (!venta) {
    throw new Error(`La venta con ID ${saleId} no existe`);
  }

  const clientName = `${venta.nombres || ''} ${venta.apellidos || ''}`.trim();
  const clientPhone = (venta.telefono || '').replace(/\D/g, '');
  const folio = (venta.folio || '').trim();

  // Buscar si ya existe una solicitud de validación previa
  const existingReq = db.prepare('SELECT * FROM validation_requests WHERE sale_id = ?').get(saleId) as any;

  if (!folio) {
    const result: SiacValidationResult = {
      status: 'riesgo',
      score: 0,
      discrepancias: ['La venta no tiene un Folio SIAC registrado.'],
      detalles: {
        folio: '',
        telefonoCoincide: false,
        planCoincide: false,
        emailCoincide: false,
        nombreCoincideConEmail: false,
        estatusSiac: null,
        estatusPisa: null,
      }
    };

    saveValidationRequest(existingReq?.id, saleId, clientName, clientPhone, result);
    return result;
  }

  const siacRecord = SiacRecords.getByFolio(folio) as any;

  if (!siacRecord) {
    const result: SiacValidationResult = {
      status: 'riesgo',
      score: 15, // Pequeño score base por tener folio escrito
      discrepancias: [`El Folio SIAC "${folio}" no fue encontrado en la base de datos oficial cargada.`],
      detalles: {
        folio,
        telefonoCoincide: false,
        planCoincide: false,
        emailCoincide: false,
        nombreCoincideConEmail: false,
        estatusSiac: null,
        estatusPisa: null,
      }
    };

    saveValidationRequest(existingReq?.id, saleId, clientName, clientPhone, result);
    return result;
  }

  // Si existe el folio, iniciamos comparación inteligente
  let score = 30; // 30% base por coincidencia exacta de Folio
  const discrepancias: string[] = [];

  // 1. Comparación de Teléfono
  const siacPhoneAsignado = (siacRecord.telefono_asignado || '').replace(/\D/g, '');
  const siacPhonePortado = (siacRecord.telefono_portado || '').replace(/\D/g, '');
  
  const phoneMatches = 
    (clientPhone && siacPhoneAsignado && clientPhone === siacPhoneAsignado) ||
    (clientPhone && siacPhonePortado && clientPhone === siacPhonePortado);

  if (phoneMatches) {
    score += 30; // +30% por teléfono coincidente
  } else {
    discrepancias.push(
      `Teléfono de la venta (${clientPhone || 'No registrado'}) no coincide con los del registro SIAC ` +
      `(Asignado: ${siacPhoneAsignado || 'Ninguno'}, Portado: ${siacPhonePortado || 'Ninguno'})`
    );
  }

  // 2. Comparación de Plan / Paquete
  const planVenta = (venta.plan || '').toLowerCase();
  const paqueteSiac = (siacRecord.paquete || '').toLowerCase();
  
  let planMatches = false;
  let planSim = 0;

  if (planVenta && paqueteSiac) {
    planSim = getSimilarity(planVenta, paqueteSiac);
    if (planSim >= 0.6 || paqueteSiac.includes(planVenta) || planVenta.includes(paqueteSiac)) {
      planMatches = true;
      score += 20; // +20% por plan/paquete similar
    }
  }

  if (!planMatches) {
    discrepancias.push(
      `El paquete contratado (${venta.plan || 'No registrado'}) difiere del registrado en SIAC (${siacRecord.paquete || 'No registrado'})`
    );
  }

  // 3. Comparación de Correo y Nombre
  let emailVenta = '';
  try {
    const meta = typeof venta.metadata === 'string' ? JSON.parse(venta.metadata) : (venta.metadata || {});
    emailVenta = (meta.correo || meta.email || venta.correo || '').trim().toLowerCase();
  } catch (e) {
    emailVenta = '';
  }

  const emailSiac = (siacRecord.correo || '').trim().toLowerCase();
  let emailMatches = false;

  if (emailVenta && emailSiac && emailVenta === emailSiac) {
    emailMatches = true;
    score += 10; // +10% por email idéntico
  }

  // Coincidencia inteligente de nombre en el prefijo de correo
  let nombreCoincideConEmail = false;
  if (clientName && emailSiac) {
    nombreCoincideConEmail = checkNameInEmail(clientName, emailSiac);
    if (nombreCoincideConEmail) {
      score += 10; // +10% de bonus por coincidencia inteligente de nombre
    }
  }

  if (emailSiac && !emailMatches && !nombreCoincideConEmail) {
    discrepancias.push(
      `El correo registrado (${emailVenta || 'No registrado'}) no coincide con el de SIAC (${emailSiac})`
    );
  }

  // Estatus de riesgo: score bajo o estatus crítico en SIAC (ej: CANCELADA, RECHAZADA)
  const isCanceled = (siacRecord.estatus_siac || '').toUpperCase().includes('CANCELADA') || 
                     (siacRecord.estatus_pisa || '').toUpperCase().includes('CANCELADO') ||
                     (siacRecord.estatus_siac || '').toUpperCase().includes('RECHAZADO');
  
  if (isCanceled) {
    score = Math.max(10, score - 30); // Penalización severa por cancelación
    discrepancias.push(`Alerta: La línea se encuentra con estado cancelado/rechazado en SIAC/PISA (${siacRecord.estatus_siac || siacRecord.estatus_pisa})`);
  }

  const status = score >= 70 ? 'validado' : 'riesgo';

  const result: SiacValidationResult = {
    status,
    score,
    discrepancias,
    detalles: {
      folio,
      telefonoCoincide: phoneMatches,
      planCoincide: planMatches,
      emailCoincide: emailMatches,
      nombreCoincideConEmail: nombreCoincideConEmail,
      estatusSiac: siacRecord.estatus_siac,
      estatusPisa: siacRecord.estatus_pisa,
    }
  };

  saveValidationRequest(existingReq?.id, saleId, clientName, clientPhone, result);

  // Actualizar también la venta en la base de datos con un estatus secundario en observaciones o metadatos
  try {
    const meta = typeof venta.metadata === 'string' ? JSON.parse(venta.metadata) : (venta.metadata || {});
    meta.siac_validated = status === 'validado' ? 'VALIDADO ✅' : 'RIESGO ⚠️';
    meta.siac_score = score;
    meta.siac_discrepancies = discrepancias;
    
    Ventas.update(saleId, {
      metadata: JSON.stringify(meta),
      // Si la validación es exitosa, podemos registrar una nota
      notas: (venta.notas || '') + `\n[SIAC ${new Date().toLocaleDateString()}] Estatus: ${status.toUpperCase()} (${score}%). Discrepancias: ${discrepancias.length}`
    });
  } catch (e) {
    console.error('[siac-validator] Error actualizando metadatos de la venta:', e);
  }

  return result;
}

// Helper para persistir el resultado de validación en validation_requests
function saveValidationRequest(
  reqId: string | undefined,
  saleId: string,
  clientName: string,
  clientPhone: string,
  result: SiacValidationResult
) {
  const notasStr = result.discrepancias.length > 0 
    ? result.discrepancias.join(' | ') 
    : 'Validación completada sin discrepancias.';

  const data = {
    id: reqId || randomUUID(),
    sale_id: saleId,
    client_name: clientName,
    client_phone: clientPhone,
    status: result.status === 'validado' ? 'validado' : 'riesgo',
    resultado: JSON.stringify(result),
    notas: notasStr.slice(0, 500), // Evitar strings excesivamente largos en la columna notas
  };

  if (reqId) {
    // Actualizar existente
    ValidationRequests.update(reqId, data);
  } else {
    // Crear nuevo. Como ValidationRequests.create no incluye el campo 'resultado', lo ejecutamos directamente
    db.prepare(`
      INSERT INTO validation_requests (id, sale_id, client_name, client_phone, status, resultado, notas)
      VALUES (@id, @sale_id, @client_name, @client_phone, @status, @resultado, @notas)
    `).run(data);
  }
}
