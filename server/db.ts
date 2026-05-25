// @ts-ignore
import Database from 'better-sqlite3';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { hashPassword } from './auth-utils';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, '..', 'data', 'heavenlydreams.db');

// Ensure data directory exists
import { mkdirSync } from 'fs';
mkdirSync(join(__dirname, '..', 'data'), { recursive: true });

function filterAllowed(data: any, allowed: string[]) {
  const safeData: any = {};
  for (const k of Object.keys(data)) {
    if (allowed.includes(k)) {
      safeData[k] = data[k];
    }
  }
  return safeData;
}

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ─── MIGRATIONS ───────────────────────────────────────────────────────────────

// If siac_records has the old schema (missing folio_siac column), recreate it
try {
  const cols = (db as any).prepare('PRAGMA table_info(siac_records)').all() as any[];
  if (cols.length > 0 && !cols.some((c: any) => c.name === 'folio_siac')) {
    db.exec('DROP TABLE IF EXISTS siac_records');
    console.log('[DB] Migración: tabla siac_records recreada con nuevo esquema');
  }
} catch {}

// ─── SCHEMA ───────────────────────────────────────────────────────────────────

db.exec(`
  -- Usuarios del sistema
  CREATE TABLE IF NOT EXISTS users (
    uid         TEXT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    email       TEXT UNIQUE NOT NULL,
    username    TEXT UNIQUE NOT NULL,
    role        TEXT NOT NULL DEFAULT 'ASESOR',
    password    TEXT NOT NULL,
    zona        TEXT,
    puesto      TEXT,
    avatar      TEXT,
    biometric_id TEXT,
    activo      INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Ventas / Folios
  CREATE TABLE IF NOT EXISTS ventas (
    id            TEXT PRIMARY KEY,
    folio         TEXT UNIQUE,
    asesor_id     TEXT NOT NULL,
    asesor_nombre TEXT,
    status        TEXT NOT NULL DEFAULT 'pendiente',
    nombres       TEXT,
    apellidos     TEXT,
    telefono      TEXT,
    direccion     TEXT,
    colonia       TEXT,
    municipio     TEXT,
    tipo_cliente  TEXT,
    tipo_servicio TEXT,
    plan          TEXT,
    renta_mensual REAL,
    zona          TEXT,
    notas         TEXT,
    fecha_solicitud TEXT,
    fecha_instalacion TEXT,
    contrato_pdf  TEXT,
    ine_pdf       TEXT,
    comprobante_pdf TEXT,
    metadata      TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (asesor_id) REFERENCES users(uid) ON DELETE SET NULL
  );

  -- Registros SIAC (columna clave: folio_siac)
  CREATE TABLE IF NOT EXISTS siac_records (
    id                  TEXT PRIMARY KEY,
    folio_siac          TEXT UNIQUE NOT NULL,
    fecha_captura       TEXT,
    estrategia          TEXT,
    promotor            TEXT,
    estatus_siac        TEXT,
    tipo_linea          TEXT,
    linea_contratada    TEXT,
    area                TEXT,
    division            TEXT,
    tienda              TEXT,
    paquete             TEXT,
    observaciones       TEXT,
    respuesta_telmex    TEXT,
    motivo_rechazo      TEXT,
    telefono_asignado   TEXT,
    telefono_portado    TEXT,
    os_alta             TEXT,
    fecha_os_alta       TEXT,
    estatus_pisa        TEXT,
    fecha_cambio_estatus TEXT,
    tipo_cliente        TEXT,
    tipo_servicio       TEXT,
    correo              TEXT,
    estatus_etapa       TEXT,
    campana             TEXT,
    created_at          TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Tickets de soporte
  CREATE TABLE IF NOT EXISTS tickets (
    id          TEXT PRIMARY KEY,
    titulo      TEXT NOT NULL,
    descripcion TEXT,
    status      TEXT NOT NULL DEFAULT 'abierto',
    prioridad   TEXT DEFAULT 'media',
    asesor_id   TEXT,
    asignado_a  TEXT,
    categoria   TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Solicitudes de validación
  CREATE TABLE IF NOT EXISTS validation_requests (
    id            TEXT PRIMARY KEY,
    sale_id       TEXT,
    client_name   TEXT,
    client_phone  TEXT,
    status        TEXT NOT NULL DEFAULT 'pendiente',
    resultado     TEXT,
    notas         TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Referidos
  CREATE TABLE IF NOT EXISTS referrals (
    id            TEXT PRIMARY KEY,
    referred_by   TEXT NOT NULL,
    nombre        TEXT,
    telefono      TEXT,
    status        TEXT NOT NULL DEFAULT 'pendiente',
    convertido    INTEGER DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Territorios
  CREATE TABLE IF NOT EXISTS territories (
    id          TEXT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    descripcion TEXT,
    asesor_id   TEXT,
    color       TEXT,
    poligono    TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Cuotas por usuario
  CREATE TABLE IF NOT EXISTS quotas (
    user_id     TEXT PRIMARY KEY,
    meta        INTEGER NOT NULL DEFAULT 0,
    periodo     TEXT,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(uid) ON DELETE CASCADE
  );

  -- Reglas de comisiones
  CREATE TABLE IF NOT EXISTS commission_rules (
    id          TEXT PRIMARY KEY,
    min_ventas  INTEGER,
    max_ventas  INTEGER,
    tasa        REAL,
    bono_meta   REAL,
    activo      INTEGER DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Catálogo de paquetes
  CREATE TABLE IF NOT EXISTS package_catalog (
    id          TEXT PRIMARY KEY,
    nombre      TEXT NOT NULL,
    megas       INTEGER,
    precio      REAL,
    descripcion TEXT,
    activo      INTEGER DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Log de auditoría
  CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    accion      TEXT NOT NULL,
    entidad     TEXT,
    entidad_id  TEXT,
    user_id     TEXT,
    user_nombre TEXT,
    detalle     TEXT,
    ip          TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Configuración general (key-value)
  CREATE TABLE IF NOT EXISTS settings (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Nóminas
  CREATE TABLE IF NOT EXISTS nominas (
    id          TEXT PRIMARY KEY,
    asesor_id   TEXT NOT NULL,
    periodo     TEXT NOT NULL,
    ventas_count INTEGER DEFAULT 0,
    monto_base  REAL DEFAULT 0,
    comisiones  REAL DEFAULT 0,
    bonos       REAL DEFAULT 0,
    total       REAL DEFAULT 0,
    status      TEXT DEFAULT 'borrador',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Anuncios / Comunicados
  CREATE TABLE IF NOT EXISTS announcements (
    id          TEXT PRIMARY KEY,
    titulo      TEXT NOT NULL,
    contenido   TEXT,
    tipo        TEXT DEFAULT 'info',
    autor_id    TEXT,
    activo      INTEGER DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Reglas de automatización (Automatix+)
  CREATE TABLE IF NOT EXISTS automation_rules (
    id                TEXT PRIMARY KEY,
    name              TEXT NOT NULL,
    event             TEXT NOT NULL,
    condition_field   TEXT,
    condition_op      TEXT,
    condition_value   TEXT,
    action_type       TEXT NOT NULL,
    action_payload    TEXT,
    active            INTEGER DEFAULT 1,
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Ejecuciones de workflows
  CREATE TABLE IF NOT EXISTS workflow_runs (
    id          TEXT PRIMARY KEY,
    rule_id     TEXT,
    event_id    TEXT,
    status      TEXT NOT NULL DEFAULT 'running',
    details     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (rule_id) REFERENCES automation_rules(id) ON DELETE SET NULL
  );

  -- Tareas programadas (Scheduler & Queues)
  CREATE TABLE IF NOT EXISTS scheduled_tasks (
    id          TEXT PRIMARY KEY,
    task_type   TEXT NOT NULL,
    priority    TEXT NOT NULL DEFAULT 'NORMAL',
    status      TEXT NOT NULL DEFAULT 'pending',
    execute_at  TEXT NOT NULL DEFAULT (datetime('now')),
    payload     TEXT,
    retries     INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 5,
    error_msg   TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Logs de tareas
  CREATE TABLE IF NOT EXISTS task_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id     TEXT NOT NULL,
    status      TEXT NOT NULL,
    message     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Logs de eventos
  CREATE TABLE IF NOT EXISTS event_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    event_name  TEXT NOT NULL,
    payload     TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Dead Letter Queue (DLQ)
  CREATE TABLE IF NOT EXISTS dead_letter_queue (
    id          TEXT PRIMARY KEY,
    task_type   TEXT NOT NULL,
    priority    TEXT NOT NULL,
    payload     TEXT,
    error_msg   TEXT,
    failed_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Historial de reintentos
  CREATE TABLE IF NOT EXISTS retry_history (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id     TEXT NOT NULL,
    attempt     INTEGER NOT NULL,
    error_msg   TEXT,
    scheduled_retry_at TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Base de conocimiento del agente para clientes nuevos
  CREATE TABLE IF NOT EXISTS client_agent_knowledge (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    content     TEXT NOT NULL,
    tags        TEXT,
    source_url  TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Flujos conversacionales automáticos del agente de clientes
  CREATE TABLE IF NOT EXISTS client_agent_flows (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    trigger     TEXT NOT NULL,
    steps       TEXT NOT NULL,
    active      INTEGER DEFAULT 1,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// ─── MIGRATIONS: ventas extra columns ─────────────────────────────────────────
const ventasMigrations = [
  'apellido_paterno TEXT', 'apellido_materno TEXT', 'curp TEXT', 'correo TEXT',
  'telefono_titular TEXT', 'telefono_referencia TEXT',
  'calle TEXT', 'numero_exterior TEXT', 'numero_interior TEXT',
  'codigo_postal TEXT', 'ciudad TEXT', 'delegacion TEXT', 'coordenadas TEXT',
  'package_id TEXT', 'paquete_nombre TEXT', 'categoria_producto TEXT',
  'streaming_elegido TEXT', 'plataformas_adicionales TEXT',
  'numero_a_portar TEXT', 'compania_actual TEXT',
  'folio_siac TEXT', 'servicio_siac TEXT',
  'ine_frente_pdf TEXT', 'ine_reverso_pdf TEXT', 'curp_pdf TEXT',
  'autorizacion_pdf TEXT', 'captura_siac_pdf TEXT',
  'anexo_portabilidad_frente_pdf TEXT', 'anexo_portabilidad_atras_pdf TEXT',
  'audio_llamada TEXT', 'video_firma TEXT',
  'doc_validations TEXT',
];
for (const col of ventasMigrations) {
  try { db.exec(`ALTER TABLE ventas ADD COLUMN ${col}`); } catch {}
}

// ─── INDEXES ──────────────────────────────────────────────────────────────────
db.exec(`
  CREATE INDEX IF NOT EXISTS idx_ventas_asesor    ON ventas (asesor_id);
  CREATE INDEX IF NOT EXISTS idx_ventas_status    ON ventas (status);
  CREATE INDEX IF NOT EXISTS idx_ventas_created   ON ventas (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ventas_zona      ON ventas (zona);
  CREATE INDEX IF NOT EXISTS idx_siac_estatus     ON siac_records (estatus_siac);
  CREATE INDEX IF NOT EXISTS idx_siac_promotor    ON siac_records (promotor);
  CREATE INDEX IF NOT EXISTS idx_audit_created    ON audit_log (created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_audit_user       ON audit_log (user_id);
  CREATE INDEX IF NOT EXISTS idx_audit_entidad    ON audit_log (entidad, entidad_id);
  CREATE INDEX IF NOT EXISTS idx_tickets_status   ON tickets (status);
  CREATE INDEX IF NOT EXISTS idx_tickets_asesor   ON tickets (asesor_id);
  CREATE INDEX IF NOT EXISTS idx_nominas_asesor   ON nominas (asesor_id);
  CREATE INDEX IF NOT EXISTS idx_referrals_by     ON referrals (referred_by);
  CREATE INDEX IF NOT EXISTS idx_valreq_sale      ON validation_requests (sale_id);
  CREATE INDEX IF NOT EXISTS idx_valreq_status    ON validation_requests (status);
`);

// Seed admin user if no users exist
const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as any).c;
if (userCount === 0) {
  const hashedPassword = hashPassword('admin123');
  db.prepare(`
    INSERT INTO users (uid, nombre, email, username, role, password, zona, activo)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run('uid_edgar', 'Edgar Lovera', 'edgar@heavenlydreams.com', 'edgar', 'GERENTE', hashedPassword, 'CDMX - Edgar Lovera');
  console.log('[DB] Usuario admin inicial creado: edgar / admin123 (hashed)');
}

// Seed agent placeholder users (for Telegram/WhatsApp bot agents)
for (const agentId of ['agente_telegram', 'agente_whatsapp']) {
  try {
    const exists = db.prepare('SELECT uid FROM users WHERE uid=?').get(agentId);
    if (!exists) {
      db.prepare(`INSERT INTO users (uid, nombre, email, username, role, password, zona, activo) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`)
        .run(agentId, `Bot ${agentId}`, `${agentId}@bot.local`, agentId, 'BOT', 'bot_no_login', 'SYSTEM');
      console.log(`[DB] Usuario bot creado: ${agentId}`);
    }
  } catch {}
}

export default db;

// ─── HELPERS ──────────────────────────────────────────────────────────────────

export const Users = {
  getAll: () => db.prepare('SELECT * FROM users WHERE activo=1 ORDER BY nombre').all(),
  getAllWithPending: () => db.prepare('SELECT * FROM users ORDER BY nombre').all(),
  getById: (uid: string) => db.prepare('SELECT * FROM users WHERE uid=?').get(uid),
  getByUsername: (username: string) => db.prepare('SELECT * FROM users WHERE username=?').get(username),
  create: (data: any) => {
    const d = { activo: 1, ...data };
    const stmt = db.prepare(`
      INSERT INTO users (uid,nombre,email,username,role,password,zona,puesto,activo)
      VALUES (@uid,@nombre,@email,@username,@role,@password,@zona,@puesto,@activo)
    `);
    return stmt.run(d);
  },
  update: (uid: string, data: any) => {
    const allowed = ['nombre','email','username','role','password','zona','puesto','avatar','biometric_id','activo'];
    const safeData: any = {};
    for (const k of Object.keys(data)) { if (allowed.includes(k)) safeData[k] = data[k]; }
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE users SET ${fields},updated_at=datetime('now') WHERE uid=@uid`).run({ ...safeData, uid });
  },
  delete: (uid: string) => db.prepare("DELETE FROM users WHERE uid=?").run(uid),
};

// Cache ventas column names for dynamic INSERT
const _ventasCols: string[] = ((db as any).prepare('PRAGMA table_info(ventas)').all() as any[]).map((c: any) => c.name);

export const Ventas = {
  getAll: () => db.prepare('SELECT * FROM ventas ORDER BY created_at DESC').all(),
  getByAsesor: (id: string) => db.prepare('SELECT * FROM ventas WHERE asesor_id=? ORDER BY created_at DESC').all(id),
  getById: (id: string) => db.prepare('SELECT * FROM ventas WHERE id=?').get(id),
  create: (data: any) => {
    // Dynamic INSERT — only include columns that exist in the table AND are present in data
    const skip = new Set(['created_at', 'updated_at']);
    const cols = _ventasCols.filter(c => !skip.has(c) && data[c] !== undefined);
    if (cols.length === 0) throw new Error('No columns to insert');
    const placeholders = cols.map(c => `@${c}`).join(',');
    return db.prepare(`INSERT INTO ventas (${cols.join(',')}) VALUES (${placeholders})`).run(data);
  },
  update: (id: string, data: any) => {
    const allowed = new Set(_ventasCols.filter(c => c !== 'id' && c !== 'created_at'));
    const safeData: any = {};
    for (const k of Object.keys(data)) { if (allowed.has(k)) safeData[k] = data[k]; }
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE ventas SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
  delete: (id: string) => db.prepare('DELETE FROM ventas WHERE id=?').run(id),
};

export const SiacRecords = {
  getAll: () => db.prepare('SELECT * FROM siac_records ORDER BY fecha_captura DESC').all(),
  search: (folio: string) => db.prepare(
    'SELECT * FROM siac_records WHERE folio_siac LIKE ? ORDER BY fecha_captura DESC LIMIT 50'
  ).all(`%${folio}%`),
  getByFolio: (folio: string) => db.prepare(
    'SELECT * FROM siac_records WHERE folio_siac = ?'
  ).get(folio),
  upsert: (data: any) => db.prepare(`
    INSERT INTO siac_records (
      id, folio_siac, fecha_captura, estrategia, promotor, estatus_siac,
      tipo_linea, linea_contratada, area, division, tienda, paquete,
      observaciones, respuesta_telmex, motivo_rechazo, telefono_asignado,
      telefono_portado, os_alta, fecha_os_alta, estatus_pisa,
      fecha_cambio_estatus, tipo_cliente, tipo_servicio, correo,
      estatus_etapa, campana
    ) VALUES (
      @id, @folio_siac, @fecha_captura, @estrategia, @promotor, @estatus_siac,
      @tipo_linea, @linea_contratada, @area, @division, @tienda, @paquete,
      @observaciones, @respuesta_telmex, @motivo_rechazo, @telefono_asignado,
      @telefono_portado, @os_alta, @fecha_os_alta, @estatus_pisa,
      @fecha_cambio_estatus, @tipo_cliente, @tipo_servicio, @correo,
      @estatus_etapa, @campana
    ) ON CONFLICT(folio_siac) DO UPDATE SET
      estatus_siac=excluded.estatus_siac,
      estatus_pisa=excluded.estatus_pisa,
      estatus_etapa=excluded.estatus_etapa,
      fecha_cambio_estatus=excluded.fecha_cambio_estatus,
      observaciones=excluded.observaciones,
      respuesta_telmex=excluded.respuesta_telmex,
      motivo_rechazo=excluded.motivo_rechazo
  `).run(data),
  deleteAll: () => db.prepare('DELETE FROM siac_records').run(),
  count: () => (db.prepare('SELECT COUNT(*) as c FROM siac_records').get() as any).c,
};

export const Tickets = {
  getAll: () => db.prepare('SELECT * FROM tickets ORDER BY created_at DESC').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO tickets (id,titulo,descripcion,status,prioridad,asesor_id,categoria)
    VALUES (@id,@titulo,@descripcion,@status,@prioridad,@asesor_id,@categoria)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['titulo', 'descripcion', 'status', 'prioridad', 'asesor_id', 'asignado_a', 'categoria'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE tickets SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
};

export const AuditLog = {
  getAll: (limit = 200) => db.prepare('SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?').all(limit),
  insert: (data: any) => db.prepare(`
    INSERT INTO audit_log (accion,entidad,entidad_id,user_id,user_nombre,detalle)
    VALUES (@accion,@entidad,@entidad_id,@user_id,@user_nombre,@detalle)
  `).run(data),
};

export const Settings = {
  get: (key: string) => {
    const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key) as any;
    return row ? JSON.parse(row.value) : null;
  },
  set: (key: string, value: any) => db.prepare(`
    INSERT INTO settings (key,value,updated_at) VALUES (?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at
  `).run(key, JSON.stringify(value)),
};

export const Referrals = {
  getAll: () => db.prepare('SELECT * FROM referrals ORDER BY created_at DESC').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO referrals (id,referred_by,nombre,telefono,status,convertido)
    VALUES (@id,@referred_by,@nombre,@telefono,@status,@convertido)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['referred_by', 'nombre', 'telefono', 'status', 'convertido'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE referrals SET ${fields} WHERE id=@id`).run({ ...safeData, id });
  },
};

export const Quotas = {
  getAll: () => db.prepare('SELECT * FROM quotas').all(),
  set: (userId: string, meta: number) => db.prepare(`
    INSERT INTO quotas (user_id,meta,updated_at) VALUES (?,?,datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET meta=excluded.meta, updated_at=excluded.updated_at
  `).run(userId, meta),
};

export const CommissionRules = {
  getAll: () => db.prepare('SELECT * FROM commission_rules WHERE activo=1').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO commission_rules (id,min_ventas,max_ventas,tasa,bono_meta)
    VALUES (@id,@min_ventas,@max_ventas,@tasa,@bono_meta)
  `).run(data),
  delete: (id: string) => db.prepare('UPDATE commission_rules SET activo=0 WHERE id=?').run(id),
};

export const PackageCatalog = {
  getAll: () => db.prepare('SELECT * FROM package_catalog WHERE activo=1').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO package_catalog (id,nombre,megas,precio,descripcion)
    VALUES (@id,@nombre,@megas,@precio,@descripcion)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['nombre', 'megas', 'precio', 'descripcion', 'activo'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE package_catalog SET ${fields} WHERE id=@id`).run({ ...safeData, id });
  },
  delete: (id: string) => db.prepare('UPDATE package_catalog SET activo=0 WHERE id=?').run(id),
};

export const Nominas = {
  getAll: () => db.prepare('SELECT * FROM nominas ORDER BY created_at DESC').all(),
  getByAsesor: (id: string) => db.prepare('SELECT * FROM nominas WHERE asesor_id=? ORDER BY created_at DESC').all(id),
  create: (data: any) => db.prepare(`
    INSERT INTO nominas (id,asesor_id,periodo,ventas_count,monto_base,comisiones,bonos,total,status)
    VALUES (@id,@asesor_id,@periodo,@ventas_count,@monto_base,@comisiones,@bonos,@total,@status)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['asesor_id', 'periodo', 'ventas_count', 'monto_base', 'comisiones', 'bonos', 'total', 'status'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE nominas SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
};

export const Territories = {
  getAll: () => db.prepare('SELECT * FROM territories').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO territories (id,nombre,descripcion,asesor_id,color,poligono)
    VALUES (@id,@nombre,@descripcion,@asesor_id,@color,@poligono)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['nombre', 'descripcion', 'asesor_id', 'color', 'poligono'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE territories SET ${fields} WHERE id=@id`).run({ ...safeData, id });
  },
  delete: (id: string) => db.prepare('DELETE FROM territories WHERE id=?').run(id),
};

export const ValidationRequests = {
  getAll: () => db.prepare('SELECT * FROM validation_requests ORDER BY created_at DESC').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO validation_requests (id,sale_id,client_name,client_phone,status,notas)
    VALUES (@id,@sale_id,@client_name,@client_phone,@status,@notas)
  `).run(data),
  update: (id: string, data: any) => {
    const allowed = ['sale_id', 'client_name', 'client_phone', 'status', 'resultado', 'notas'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE validation_requests SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
};

export const Announcements = {
  getAll: () => db.prepare('SELECT * FROM announcements WHERE activo=1 ORDER BY created_at DESC').all(),
  create: (data: any) => db.prepare(`
    INSERT INTO announcements (id,titulo,contenido,tipo,autor_id)
    VALUES (@id,@titulo,@contenido,@tipo,@autor_id)
  `).run(data),
  delete: (id: string) => db.prepare('UPDATE announcements SET activo=0 WHERE id=?').run(id),
};

export const AutomatixDb = {
  // Automation Rules
  getRules: () => db.prepare('SELECT * FROM automation_rules WHERE active=1 ORDER BY created_at DESC').all(),
  getAllRules: () => db.prepare('SELECT * FROM automation_rules ORDER BY created_at DESC').all(),
  createRule: (data: any) => db.prepare(`
    INSERT INTO automation_rules (id, name, event, condition_field, condition_op, condition_value, action_type, action_payload, active)
    VALUES (@id, @name, @event, @condition_field, @condition_op, @condition_value, @action_type, @action_payload, @active)
  `).run({ active: 1, condition_field: null, condition_op: null, condition_value: null, action_payload: null, ...data }),
  updateRule: (id: string, data: any) => {
    const allowed = ['name', 'event', 'condition_field', 'condition_op', 'condition_value', 'action_type', 'action_payload', 'active'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE automation_rules SET ${fields} WHERE id=@id`).run({ ...safeData, id });
  },
  deleteRule: (id: string) => db.prepare('DELETE FROM automation_rules WHERE id=?').run(id),

  // Scheduled Tasks
  getPendingTasks: () => db.prepare("SELECT * FROM scheduled_tasks WHERE status='pending' AND execute_at <= datetime('now') ORDER BY priority='CRITICAL' DESC, priority='HIGH' DESC, priority='NORMAL' DESC, priority='LOW' DESC, execute_at ASC").all(),
  getTasks: (limit = 100) => db.prepare('SELECT * FROM scheduled_tasks ORDER BY created_at DESC LIMIT ?').all(limit),
  createTask: (data: any) => db.prepare(`
    INSERT INTO scheduled_tasks (id, task_type, priority, status, execute_at, payload, retries, max_retries, error_msg)
    VALUES (@id, @task_type, @priority, @status, @execute_at, @payload, @retries, @max_retries, @error_msg)
  `).run({ status: 'pending', priority: 'NORMAL', retries: 0, max_retries: 5, execute_at: new Date().toISOString(), error_msg: null, payload: null, ...data }),
  updateTask: (id: string, data: any) => {
    const allowed = ['priority', 'status', 'execute_at', 'payload', 'retries', 'max_retries', 'error_msg'];
    const safeData = filterAllowed(data, allowed);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE scheduled_tasks SET ${fields}, updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
  deleteTask: (id: string) => db.prepare('DELETE FROM scheduled_tasks WHERE id=?').run(id),

  // Workflow Runs
  createWorkflowRun: (data: any) => db.prepare(`
    INSERT INTO workflow_runs (id, rule_id, event_id, status, details)
    VALUES (@id, @rule_id, @event_id, @status, @details)
  `).run({ status: 'running', details: null, ...data }),
  updateWorkflowRun: (id: string, status: string, details: string) => db.prepare(`
    UPDATE workflow_runs SET status=?, details=? WHERE id=?
  `).run(status, details, id),
  getWorkflowRuns: (limit = 100) => db.prepare('SELECT * FROM workflow_runs ORDER BY created_at DESC LIMIT ?').all(limit),

  // Logs
  logTask: (taskId: string, status: string, message: string) => db.prepare(`
    INSERT INTO task_logs (task_id, status, message) VALUES (?, ?, ?)
  `).run(taskId, status, message),
  getTaskLogs: (taskId: string) => db.prepare('SELECT * FROM task_logs WHERE task_id=? ORDER BY created_at DESC').all(taskId),
  getAllTaskLogs: (limit = 100) => db.prepare('SELECT * FROM task_logs ORDER BY created_at DESC LIMIT ?').all(limit),

  logEvent: (eventName: string, payload: any) => db.prepare(`
    INSERT INTO event_logs (event_name, payload) VALUES (?, ?)
  `).run(eventName, typeof payload === 'string' ? payload : JSON.stringify(payload)),
  getEventLogs: (limit = 100) => db.prepare('SELECT * FROM event_logs ORDER BY created_at DESC LIMIT ?').all(limit),

  // Dead Letter Queue
  addToDLQ: (data: any) => db.prepare(`
    INSERT INTO dead_letter_queue (id, task_type, priority, payload, error_msg)
    VALUES (@id, @task_type, @priority, @payload, @error_msg)
  `).run(data),
  getDLQ: () => db.prepare('SELECT * FROM dead_letter_queue ORDER BY failed_at DESC').all(),
  removeFromDLQ: (id: string) => db.prepare('DELETE FROM dead_letter_queue WHERE id=?').run(id),
  getDLQById: (id: string) => db.prepare('SELECT * FROM dead_letter_queue WHERE id=?').get(id),

  // Retry History
  logRetry: (data: any) => db.prepare(`
    INSERT INTO retry_history (task_id, attempt, error_msg, scheduled_retry_at)
    VALUES (@task_id, @attempt, @error_msg, @scheduled_retry_at)
  `).run(data),
  getRetryHistory: (taskId: string) => db.prepare('SELECT * FROM retry_history WHERE task_id=? ORDER BY created_at ASC').all(taskId),
};

export const ClientAgentDb = {
  getKnowledge: (limit = 200) => db.prepare('SELECT * FROM client_agent_knowledge ORDER BY updated_at DESC LIMIT ?').all(limit),
  searchKnowledge: (query: string, limit = 5) => {
    const q = `%${query.toLowerCase()}%`;
    return db.prepare(`
      SELECT * FROM client_agent_knowledge
      WHERE lower(title) LIKE ? OR lower(content) LIKE ? OR lower(tags) LIKE ?
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(q, q, q, limit);
  },
  createKnowledge: (data: any) => db.prepare(`
    INSERT INTO client_agent_knowledge (id,title,content,tags,source_url)
    VALUES (@id,@title,@content,@tags,@source_url)
  `).run({ tags: null, source_url: null, ...data }),
  updateKnowledge: (id: string, data: any) => {
    const safeData = filterAllowed(data, ['title', 'content', 'tags', 'source_url']);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE client_agent_knowledge SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
  deleteKnowledge: (id: string) => db.prepare('DELETE FROM client_agent_knowledge WHERE id=?').run(id),

  getFlows: () => db.prepare('SELECT * FROM client_agent_flows ORDER BY created_at DESC').all(),
  getActiveFlows: () => db.prepare('SELECT * FROM client_agent_flows WHERE active=1 ORDER BY created_at DESC').all(),
  createFlow: (data: any) => db.prepare(`
    INSERT INTO client_agent_flows (id,name,trigger,steps,active)
    VALUES (@id,@name,@trigger,@steps,@active)
  `).run({ active: 1, ...data }),
  updateFlow: (id: string, data: any) => {
    const safeData = filterAllowed(data, ['name', 'trigger', 'steps', 'active']);
    if (Object.keys(safeData).length === 0) return;
    const fields = Object.keys(safeData).map(k => `${k}=@${k}`).join(',');
    return db.prepare(`UPDATE client_agent_flows SET ${fields},updated_at=datetime('now') WHERE id=@id`).run({ ...safeData, id });
  },
  deleteFlow: (id: string) => db.prepare('DELETE FROM client_agent_flows WHERE id=?').run(id),
};
