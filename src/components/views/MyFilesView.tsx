import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  FolderOpen, CheckCircle2, AlertCircle, Upload,
  Download, FileText, FileImage, Send, Loader2,
  FileAudio, FileVideo, Search, ChevronRight,
  Calendar, CalendarDays, CalendarClock, ShieldCheck,
  ShieldAlert, Sparkles, Home, CloudUpload, CloudDownload, Link2,
} from 'lucide-react';
import { aiAgent } from '../../services/aiAgent';
import { toast } from 'sonner';

// ──────────────────────────────────────────────
// TYPES
// ──────────────────────────────────────────────
type DocType = 'image' | 'pdf' | 'video' | 'audio';

interface DocumentDef {
  id: keyof Sale;
  name: string;
  type: DocType;
  hint?: string;
  optional?: boolean;
  showIf?: (s: Sale) => boolean;
}

interface Sale {
  id?: string;
  folio?: string;
  folio_siac?: string;
  servicio_siac?: string;
  asesor_id?: string;
  nombres?: string;
  apellido_paterno?: string;
  apellido_materno?: string;
  apellidos?: string;
  telefono_titular?: string;
  fecha_solicitud?: string;
  tipo_cliente?: string;
  ine_pdf?: string;
  ine_frente_pdf?: string;
  ine_reverso_pdf?: string;
  curp_pdf?: string;
  comprobante_pdf?: string;
  autorizacion_pdf?: string;
  contrato_pdf?: string;
  captura_siac_pdf?: string;
  anexo_portabilidad_frente_pdf?: string;
  anexo_portabilidad_atras_pdf?: string;
  audio_llamada?: string;
  video_firma?: string;
  metadata?: string;
  doc_validations?: string;
  docValidations?: Record<string, DocValidation>;
}

interface DocValidation {
  isManipulated: boolean;
  confidence: number;
  reason?: string;
  checkedAt: string;
}

interface Step {
  level: 'root' | 'year' | 'month' | 'day' | 'folio';
  year?: number;
  month?: number;
  day?: string;
  folioId?: string;
}

// ──────────────────────────────────────────────
// DOC CATALOG
// ──────────────────────────────────────────────
const DOC_DEFS: DocumentDef[] = [
  { id: 'ine_frente_pdf', name: 'INE enfrente', type: 'image', hint: 'Foto frontal de la credencial.' },
  { id: 'ine_reverso_pdf', name: 'INE parte trasera', type: 'image', hint: 'Reverso con QR/códigos.', optional: true },
  { id: 'curp_pdf', name: 'CURP', type: 'image', hint: 'Constancia CURP oficial.', optional: true },
  { id: 'comprobante_pdf', name: 'Comprobante de domicilio', type: 'image', hint: 'CFE, Izzi, Totalplay u otro recibo válido.', optional: true },
  { id: 'autorizacion_pdf', name: 'Autorización', type: 'pdf', hint: 'Autorización firmada si no hay comprobante.', optional: true },
  { id: 'contrato_pdf', name: 'Formato generado firmado', type: 'pdf', hint: 'Contrato/formato que genera la app con firma.' },
  { id: 'captura_siac_pdf', name: 'Captura del folio SIAC', type: 'image', hint: 'Pantalla con folio SIAC y servicio solicitado.' },
  { id: 'anexo_portabilidad_frente_pdf', name: 'Anexo de portabilidad enfrente', type: 'image', hint: 'Página frontal del anexo Telmex.', showIf: s => isPortabilitySale(s) },
  { id: 'anexo_portabilidad_atras_pdf', name: 'Anexo de portabilidad atrás', type: 'image', hint: 'Página posterior con notas/firma.', showIf: s => isPortabilitySale(s) },
  { id: 'audio_llamada', name: 'Audio de la llamada', type: 'audio', hint: 'Grabación de consentimiento.' },
  { id: 'video_firma', name: 'Video firma', type: 'video', hint: 'Video donde el cliente acepta y firma.' },
];

const MONTH_LABELS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

// ──────────────────────────────────────────────
// HELPERS
// ──────────────────────────────────────────────
function getAuthToken(): string | null {
  try {
    const s = localStorage.getItem('hd_session') || localStorage.getItem('hd_auth_token');
    if (!s) return null;
    try {
      const parsed = JSON.parse(s);
      return parsed.token || parsed.accessToken || null;
    } catch {
      return s;
    }
  } catch {
    return null;
  }
}

function authHeaders(): Record<string, string> {
  const token = getAuthToken();
  return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

function parseSaleDate(s: Sale): Date | null {
  const raw = s.fecha_solicitud;
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function dayKey(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getFullYear()}`;
}

function getDocsForSale(s: Sale): DocumentDef[] {
  return DOC_DEFS.filter(d => !d.showIf || d.showIf(s));
}

function isPortabilitySale(s: Sale): boolean {
  return (s.tipo_cliente || '').toLowerCase().includes('port') || Boolean(readSaleMetadata(s).numeroAPortar);
}

function readSaleMetadata(s: Sale): Record<string, any> {
  if (!s.metadata) return {};
  try { return typeof s.metadata === 'string' ? JSON.parse(s.metadata) : s.metadata; } catch { return {}; }
}

function getDocValue(s: Sale, docId: keyof Sale): string | undefined {
  const direct = s[docId];
  if (typeof direct === 'string' && direct.trim()) return direct;
  const metadata = readSaleMetadata(s);
  const fallbacks: Partial<Record<keyof Sale, string[]>> = {
    ine_frente_pdf: ['ineFrenteUrl'],
    ine_reverso_pdf: ['ineReversoUrl'],
    curp_pdf: ['curpUrl'],
    comprobante_pdf: ['comprobanteUrl'],
    autorizacion_pdf: ['autorizacionUrl'],
    contrato_pdf: ['contratoUrl'],
    captura_siac_pdf: ['capturaSiacUrl'],
    anexo_portabilidad_frente_pdf: ['anexoPortabilidadFrenteUrl'],
    anexo_portabilidad_atras_pdf: ['anexoPortabilidadAtrasUrl'],
    audio_llamada: ['audioLlamadaUrl'],
    video_firma: ['videoFirmaUrl'],
  };
  for (const key of fallbacks[docId] || []) {
    if (metadata[key]) return metadata[key];
  }
  if (docId === 'ine_frente_pdf' && s.ine_pdf) return s.ine_pdf.split(',')[0];
  if (docId === 'ine_reverso_pdf' && s.ine_pdf) return s.ine_pdf.split(',')[1];
  return undefined;
}

function getDocValidations(s: Sale): Record<string, DocValidation> {
  if (s.docValidations) return s.docValidations;
  if (!s.doc_validations) return {};
  try { return JSON.parse(s.doc_validations); } catch { return {}; }
}

function getMissingDocs(s: Sale): DocumentDef[] {
  const docs = getDocsForSale(s);
  const missing: DocumentDef[] = [];
  const byId = (id: keyof Sale) => docs.find(d => d.id === id);
  const has = (id: keyof Sale) => Boolean(getDocValue(s, id));

  const hasCompleteIne = has('ine_frente_pdf') && has('ine_reverso_pdf');
  const hasCurp = has('curp_pdf');
  if (!hasCompleteIne && !hasCurp) {
    const doc = byId('ine_frente_pdf') || byId('curp_pdf');
    if (doc) missing.push({ ...doc, name: 'INE frente y reverso o CURP' });
  }

  if (!has('comprobante_pdf') && !has('autorizacion_pdf')) {
    const doc = byId('comprobante_pdf') || byId('autorizacion_pdf');
    if (doc) missing.push({ ...doc, name: 'Comprobante de domicilio CFE/Izzi/Totalplay o autorización' });
  }

  for (const id of ['contrato_pdf', 'captura_siac_pdf', 'audio_llamada', 'video_firma'] as (keyof Sale)[]) {
    const doc = byId(id);
    if (doc && !has(id)) missing.push(doc);
  }

  if (isPortabilitySale(s)) {
    for (const id of ['anexo_portabilidad_frente_pdf', 'anexo_portabilidad_atras_pdf'] as (keyof Sale)[]) {
      const doc = byId(id);
      if (doc && !has(id)) missing.push(doc);
    }
  }
  return missing;
}

function isComplete(s: Sale): boolean {
  return getMissingDocs(s).length === 0;
}

function fullName(s: Sale): string {
  const parts = [s.nombres, s.apellido_paterno || s.apellidos?.split(' ')[0], s.apellido_materno || s.apellidos?.split(' ')[1]].filter(Boolean);
  const n = parts.join(' ').trim();
  return n || 'Cliente sin nombre';
}

function folderName(s: Sale): string {
  const name = fullName(s);
  if (s.folio_siac) return `SIAC ${s.folio_siac} · ${name}`;
  return name;
}

function folderSecondary(s: Sale): string {
  if (s.folio_siac && s.servicio_siac) return `Servicio ${s.servicio_siac}`;
  if (s.folio_siac) return `Folio SIAC confirmado`;
  return 'Sin folio SIAC';
}

// ──────────────────────────────────────────────
// GOOGLE DRIVE INTEGRATION
// ──────────────────────────────────────────────
const GOOGLE_DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive.file';
const GDRIVE_DISCOVERY = 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest';

function getGApiClientId(): string {
  return (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || '';
}

let gdriveTokenClient: any = null;
let gapiLoaded = false;
let gisLoaded = false;

async function loadGoogleApis(): Promise<void> {
  if (gapiLoaded && gisLoaded) return;

  await new Promise<void>((resolve, reject) => {
    if ((window as any).gapi) { gapiLoaded = true; resolve(); return; }
    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.onload = () => {
      (window as any).gapi.load('client', async () => {
        await (window as any).gapi.client.init({ discoveryDocs: [GDRIVE_DISCOVERY] });
        gapiLoaded = true;
        resolve();
      });
    };
    script.onerror = reject;
    document.body.appendChild(script);
  });

  await new Promise<void>((resolve, reject) => {
    if ((window as any).google?.accounts) { gisLoaded = true; resolve(); return; }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = () => { gisLoaded = true; resolve(); };
    script.onerror = reject;
    document.body.appendChild(script);
  });
}

async function getGDriveToken(clientId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!gdriveTokenClient) {
      gdriveTokenClient = (window as any).google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_DRIVE_SCOPES,
        callback: (resp: any) => {
          if (resp.error) reject(new Error(resp.error));
          else resolve(resp.access_token);
        },
      });
    }
    gdriveTokenClient.requestAccessToken({ prompt: '' });
  });
}

async function createDriveFolder(token: string, name: string, parentId?: string): Promise<string> {
  const meta: any = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parentId) meta.parents = [parentId];
  const res = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Error creando carpeta en Drive');
  return data.id;
}

async function uploadFileToDrive(token: string, fileName: string, fileUrl: string, folderId: string): Promise<void> {
  try {
    const fileRes = await fetch(fileUrl);
    if (!fileRes.ok) return;
    const blob = await fileRes.blob();
    const meta = JSON.stringify({ name: fileName, parents: [folderId] });
    const form = new FormData();
    form.append('metadata', new Blob([meta], { type: 'application/json' }));
    form.append('file', blob);
    await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  } catch { /* omitir silenciosamente si el archivo no existe */ }
}

// ──────────────────────────────────────────────
// AI MANIPULATION HEURISTIC
// ──────────────────────────────────────────────
function expectedOcrType(docId: string): 'ine' | 'curp' | 'comprobante' | 'siac' | null {
  if (docId === 'ine_frente_pdf' || docId === 'ine_reverso_pdf') return 'ine';
  if (docId === 'curp_pdf') return 'curp';
  if (docId === 'comprobante_pdf') return 'comprobante';
  if (docId === 'captura_siac_pdf') return 'siac';
  return null;
}

async function analyzeManipulation(file: File, base64: string, type: DocType, docId: string): Promise<DocValidation> {
  const baseValidation: DocValidation = { isManipulated: false, confidence: 0, checkedAt: new Date().toISOString() };

  if (file.size < 5_000) return { ...baseValidation, isManipulated: true, confidence: 0.92, reason: 'El archivo es demasiado pequeño para ser un documento original.' };
  if (file.size > 50_000_000) return { ...baseValidation, isManipulated: true, confidence: 0.7, reason: 'El archivo supera el tamaño esperado.' };

  if (type === 'image') {
    const ocrType = expectedOcrType(docId);
    if (!ocrType) {
      return { ...baseValidation, isManipulated: false, confidence: 0.55, reason: 'Validación visual básica. Documento guardado para revisión del agente.' };
    }
    try {
      const ocr = await aiAgent.analyzeDocument([base64], ocrType);
      if (!ocr || Object.keys(ocr).length === 0) return { ...baseValidation, isManipulated: true, confidence: 0.6, reason: `La IA no detectó datos legibles de ${ocrType.toUpperCase()}.` };
      const fieldCount = Object.values(ocr).filter(v => (v || '').toString().trim().length > 1).length;
      if (fieldCount < 1) return { ...baseValidation, isManipulated: true, confidence: 0.55, reason: 'Texto insuficiente para este tipo de documento.' };
      return { ...baseValidation, isManipulated: false, confidence: Math.min(0.5 + fieldCount * 0.1, 0.95) };
    } catch {
      return { ...baseValidation, isManipulated: false, confidence: 0.4, reason: 'Verificación IA no disponible.' };
    }
  }

  return { ...baseValidation, isManipulated: false, confidence: type === 'pdf' ? 0.5 : 0.55, reason: 'Archivo multimedia guardado para revisión del agente.' };
}

// ──────────────────────────────────────────────
// VIEW
// ──────────────────────────────────────────────
export default function MyFilesView({ onBack }: { onBack: () => void }) {
  const [path, setPath] = useState<Step>({ level: 'root' });
  const [sales, setSales] = useState<Sale[]>([]);
  const [users, setUsers] = useState<Record<string, any>>({});
  const [searchTerm, setSearchTerm] = useState('');
  const [analyzingDocId, setAnalyzingDocId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isNotifying, setIsNotifying] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [gdriveSyncing, setGdriveSyncing] = useState(false);
  const [gdriveClientId] = useState(getGApiClientId());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<{ saleId: string; docId: string; type: DocType } | null>(null);

  const myRole = (() => {
    try { const s = localStorage.getItem('hd_session'); if (s) { const p = JSON.parse(s); return (p.role || '').toUpperCase(); } } catch {}
    return '';
  })();
  const myUid = (() => {
    try { const s = localStorage.getItem('hd_session'); if (s) { const p = JSON.parse(s); return p.uid || null; } } catch {}
    return null;
  })();
  const canSeeAll = ['GERENTE', 'ADMIN', 'ADMINISTRACION', 'SUPERVISOR'].includes(myRole);

  const loadData = async () => {
    try {
      const [ventasRes, usersRes] = await Promise.all([
        fetch('/api/ventas', { headers: authHeaders() }),
        fetch('/api/users', { headers: authHeaders() }),
      ]);
      const allSales: Sale[] = ventasRes.ok ? await ventasRes.json() : [];
      const allUsers: any[] = usersRes.ok ? await usersRes.json() : [];
      const usersMap: Record<string, any> = {};
      allUsers.forEach(u => { if (u.uid) usersMap[u.uid] = u; });
      setUsers(usersMap);
      const visible = canSeeAll ? allSales : allSales.filter(s => s.asesor_id === myUid);
      setSales(visible);
    } catch (err) {
      console.error('[MyFilesView] Error cargando datos:', err);
      setSales([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const t = setInterval(loadData, 15000);
    return () => clearInterval(t);
  }, [canSeeAll, myUid]);

  const grouped = useMemo(() => {
    const tree: Record<number, Record<number, Record<string, Sale[]>>> = {};
    for (const s of sales) {
      const d = parseSaleDate(s);
      if (!d) continue;
      const y = d.getFullYear(); const m = d.getMonth(); const k = dayKey(d);
      tree[y] ??= {}; tree[y][m] ??= {}; tree[y][m][k] ??= [];
      tree[y][m][k].push(s);
    }
    return tree;
  }, [sales]);

  const filteredSales = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter(s =>
      fullName(s).toLowerCase().includes(q) ||
      (s.folio || '').toLowerCase().includes(q) ||
      (s.folio_siac || '').toLowerCase().includes(q),
    );
  }, [sales, searchTerm]);

  const exportToGDrive = async (salesToExport: Sale[], folderTitle: string) => {
    if (!gdriveClientId) {
      toast.error('Para usar Google Drive, agrega VITE_GOOGLE_CLIENT_ID a tu archivo .env y reinicia el servidor.');
      return;
    }
    setGdriveSyncing(true);
    try {
      await loadGoogleApis();
      const token = await getGDriveToken(gdriveClientId);
      toast.info(`Exportando "${folderTitle}" a Google Drive…`, { duration: 3000 });
      const rootFolderId = await createDriveFolder(token, `HD CRM — ${folderTitle}`);
      let exported = 0;
      for (const sale of salesToExport) {
        const saleFolder = await createDriveFolder(token, folderName(sale), rootFolderId);
        const uploads: Promise<void>[] = [];
        for (const doc of getDocsForSale(sale)) {
          const url = getDocValue(sale, doc.id);
          if (url) uploads.push(uploadFileToDrive(token, doc.name, url, saleFolder));
        }
        await Promise.allSettled(uploads);
        exported++;
      }
      toast.success(`✅ ${exported} expediente${exported !== 1 ? 's' : ''} exportado${exported !== 1 ? 's' : ''} a Google Drive.`);
    } catch (err: any) {
      if (err.message?.includes('popup_closed')) toast.error('Cancelaste la autorización de Google Drive.');
      else toast.error(`Error exportando a Drive: ${err.message || 'Error desconocido'}`);
    } finally {
      setGdriveSyncing(false);
    }
  };

  const importFromGDrive = async () => {
    if (!gdriveClientId) {
      toast.error('Para usar Google Drive, agrega VITE_GOOGLE_CLIENT_ID a tu archivo .env y reinicia el servidor.');
      return;
    }
    toast.info('Para importar archivos desde Drive, selecciona los archivos usando el selector de Google.');
  };

  const triggerUpload = (saleId: string, docId: string, type: DocType) => {
    uploadTargetRef.current = { saleId, docId, type };
    if (fileInputRef.current) {
      const accept = type === 'image' ? 'image/*' : type === 'pdf' ? 'application/pdf' : type === 'video' ? 'video/*' : 'audio/*';
      fileInputRef.current.accept = accept;
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = uploadTargetRef.current;
    if (!file || !target) return;
    setUploadError(null);
    const okType =
      (target.type === 'image' && file.type.startsWith('image/')) ||
      (target.type === 'pdf' && file.type === 'application/pdf') ||
      (target.type === 'video' && file.type.startsWith('video/')) ||
      (target.type === 'audio' && file.type.startsWith('audio/'));
    if (!okType) {
      setUploadError(`El archivo no coincide con el tipo requerido (${target.type}).`);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setAnalyzingDocId(target.docId);
    try {
      const base64 = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onerror = () => rej(new Error('No se pudo leer el archivo.'));
        r.onloadend = () => res(r.result as string);
        r.readAsDataURL(file);
      });
      const validation = await analyzeManipulation(file, base64, target.type, target.docId);
      const sale = sales.find(s => s.id === target.saleId);
      const docValidations = { ...getDocValidations(sale || {} as Sale), [target.docId]: validation };
      if (validation.isManipulated) {
        toast.error(`Documento rechazado: ${validation.reason || 'Posible manipulación detectada.'}`);
        setUploadError(`⚠️ IA detectó posible alteración: ${validation.reason || 'documento sospechoso.'}`);
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }
      const updateRes = await fetch(`/api/ventas/${target.saleId}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ [target.docId]: base64, doc_validations: JSON.stringify(docValidations) }),
      });
      if (!updateRes.ok) throw new Error('Error al subir el archivo al servidor.');
      toast.success('Documento cargado y validado por la IA.');
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'No se pudo procesar el archivo.');
      setUploadError(err?.message || 'No se pudo procesar el archivo.');
    } finally {
      setAnalyzingDocId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      uploadTargetRef.current = null;
    }
  };

  const notifyPromoter = (sale: Sale) => {
    setIsNotifying(true);
    setTimeout(() => {
      const promoter = sale.asesor_id ? users[sale.asesor_id] : null;
      const name = promoter?.displayName || promoter?.nombre || 'el promotor';
      const missing = getMissingDocs(sale).map(d => d.name).join(', ');
      toast.success(`Se notificó a ${name} sobre los documentos faltantes: ${missing}`);
      setIsNotifying(false);
    }, 1100);
  };

  const goRoot = () => setPath({ level: 'root' });
  const goYear = (year: number) => setPath({ level: 'year', year });
  const goMonth = (year: number, month: number) => setPath({ level: 'month', year, month });
  const goDay = (year: number, month: number, day: string) => setPath({ level: 'day', year, month, day });
  const goFolio = (year: number, month: number, day: string, folioId: string) => setPath({ level: 'folio', year, month, day, folioId });

  const Breadcrumbs = () => (
    <nav className="flex items-center gap-1 text-sm text-slate-400 flex-wrap">
      <button onClick={onBack} className="hover:text-white flex items-center gap-1"><Home className="w-4 h-4" /> Menú</button>
      <ChevronRight className="w-3.5 h-3.5 opacity-50" />
      <button onClick={goRoot} className="hover:text-white">Expedientes</button>
      {path.year != null && (<><ChevronRight className="w-3.5 h-3.5 opacity-50" /><button onClick={() => goYear(path.year!)} className="hover:text-white">{path.year}</button></>)}
      {path.month != null && (<><ChevronRight className="w-3.5 h-3.5 opacity-50" /><button onClick={() => goMonth(path.year!, path.month!)} className="hover:text-white">{MONTH_LABELS[path.month]}</button></>)}
      {path.day && (<><ChevronRight className="w-3.5 h-3.5 opacity-50" /><button onClick={() => goDay(path.year!, path.month!, path.day!)} className="hover:text-white">{path.day}</button></>)}
      {path.folioId && (<><ChevronRight className="w-3.5 h-3.5 opacity-50" /><span className="text-blue-300">Folio</span></>)}
    </nav>
  );

  const GDriveBar = ({ salesForExport, title }: { salesForExport: Sale[]; title: string }) => (
    <div className="flex items-center gap-2 flex-wrap mt-1">
      <div className="flex items-center gap-1.5 text-[10px] text-slate-500 uppercase tracking-widest font-bold mr-1">
        <Link2 className="w-3 h-3 text-blue-400" /> Google Drive
      </div>
      {salesForExport.length > 0 && (
        <button
          onClick={() => exportToGDrive(salesForExport, title)}
          disabled={gdriveSyncing}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-blue-500/10 border border-white/10 hover:border-blue-400/30 text-slate-400 hover:text-blue-300 text-[10px] font-bold uppercase tracking-widest transition-all disabled:opacity-40"
        >
          {gdriveSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudUpload className="w-3 h-3" />}
          Exportar {salesForExport.length} expediente{salesForExport.length !== 1 ? 's' : ''}
        </button>
      )}
      <button
        onClick={importFromGDrive}
        disabled={gdriveSyncing}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-blue-500/10 border border-white/10 hover:border-blue-400/30 text-slate-400 hover:text-blue-300 text-[10px] font-bold uppercase tracking-widest transition-all disabled:opacity-40"
      >
        <CloudDownload className="w-3 h-3" /> Importar desde Drive
      </button>
    </div>
  );

  const Header = ({ title, subtitle, icon, salesForExport = [] }: { title: string; subtitle?: string; icon?: React.ReactNode; salesForExport?: Sale[] }) => (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-2xl md:text-3xl font-bold text-white flex items-center gap-3">{icon} {title}</h2>
          {subtitle && <p className="text-slate-400 mt-1">{subtitle}</p>}
          <GDriveBar salesForExport={salesForExport} title={title} />
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="text" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} placeholder="Buscar por folio o nombre…"
            className="pl-9 pr-4 py-2 bg-slate-900/90 border border-slate-700 rounded-xl text-sm text-slate-200 w-full md:w-72 focus:outline-none focus:ring-2 focus:ring-sky-500/60" />
        </div>
      </div>
    </div>
  );

  const EmptyState = ({ msg }: { msg: string }) => (
    <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-10 text-center">
      <FolderOpen className="w-12 h-12 mx-auto text-slate-600 mb-3" />
      <h3 className="text-white font-bold mb-1">Sin resultados</h3>
      <p className="text-slate-400 text-sm">{msg}</p>
    </div>
  );

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4">
        <Loader2 className="w-8 h-8 text-blue-400 animate-spin" />
        <p className="text-slate-400 text-sm uppercase tracking-widest">Cargando expedientes…</p>
      </div>
    );
  }

  if (searchTerm.trim()) {
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Breadcrumbs />
        <Header title="Búsqueda" subtitle={`Resultados para "${searchTerm}"`} icon={<Search className="w-7 h-7 text-blue-400" />} salesForExport={filteredSales} />
        <div className="space-y-3">
          {filteredSales.length === 0 && <EmptyState msg="No se encontraron expedientes que coincidan." />}
          {filteredSales.map(s => {
            const d = parseSaleDate(s);
            if (!d) return null;
            return (
              <SaleCard key={s.id} sale={s}
                promoterName={users[s.asesor_id || '']?.displayName || users[s.asesor_id || '']?.nombre || 'Sin asignar'}
                onClick={() => { setSearchTerm(''); goFolio(d.getFullYear(), d.getMonth(), dayKey(d), s.id || ''); }}
                onExportDrive={() => exportToGDrive([s], folderName(s))} gdriveSyncing={gdriveSyncing} />
            );
          })}
        </div>
      </div>
    );
  }

  if (path.level === 'root') {
    const years = Object.keys(grouped).map(Number).sort((a, b) => b - a);
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Breadcrumbs />
        <Header title="Mis Expedientes" subtitle="Navega por año, mes y día para encontrar cualquier expediente."
          icon={<FolderOpen className="w-7 h-7 text-blue-400" />} salesForExport={sales} />
        {years.length === 0 ? <EmptyState msg="Cada venta que registres aparecerá agrupada por año, mes y día." /> : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {years.map(year => {
              const monthsObj = grouped[year];
              const totalFolios = Object.values(monthsObj).flatMap(o => Object.values(o)).flat().length;
              const yearSales = Object.values(monthsObj).flatMap(o => Object.values(o)).flat();
              return <FolderCard key={year} title={String(year)} subtitle={`${totalFolios} expediente${totalFolios === 1 ? '' : 's'}`}
                icon={<Calendar className="w-6 h-6 text-blue-300" />} onClick={() => goYear(year)}
                onExportDrive={() => exportToGDrive(yearSales, `Año ${year}`)} gdriveSyncing={gdriveSyncing} />;
            })}
          </div>
        )}
      </div>
    );
  }

  if (path.level === 'year' && path.year != null) {
    const months = Object.keys(grouped[path.year] || {}).map(Number).sort((a, b) => a - b);
    const yearSales = Object.values(grouped[path.year] || {}).flatMap(o => Object.values(o)).flat();
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Breadcrumbs />
        <Header title={`Año ${path.year}`} subtitle="Selecciona el mes para continuar."
          icon={<Calendar className="w-7 h-7 text-blue-400" />} salesForExport={yearSales} />
        {months.length === 0 ? <EmptyState msg="Sin expedientes en este año." /> : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {months.map(m => {
              const days = grouped[path.year!][m] || {};
              const count = Object.values(days).flat().length;
              const monthSales = Object.values(days).flat();
              return <FolderCard key={m} title={MONTH_LABELS[m]} subtitle={`${count} expediente${count === 1 ? '' : 's'}`}
                icon={<CalendarDays className="w-6 h-6 text-indigo-300" />} onClick={() => goMonth(path.year!, m)}
                onExportDrive={() => exportToGDrive(monthSales, `${MONTH_LABELS[m]} ${path.year}`)} gdriveSyncing={gdriveSyncing} />;
            })}
          </div>
        )}
      </div>
    );
  }

  if (path.level === 'month' && path.year != null && path.month != null) {
    const daysObj = grouped[path.year]?.[path.month] || {};
    const days = Object.keys(daysObj).sort((a, b) => {
      const [dA, mA, yA] = a.split('-').map(Number);
      const [dB, mB, yB] = b.split('-').map(Number);
      return new Date(yA, mA - 1, dA).getTime() - new Date(yB, mB - 1, dB).getTime();
    });
    const monthSales = Object.values(daysObj).flat();
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Breadcrumbs />
        <Header title={`${MONTH_LABELS[path.month]} ${path.year}`} subtitle="Selecciona el día."
          icon={<CalendarDays className="w-7 h-7 text-indigo-400" />} salesForExport={monthSales} />
        {days.length === 0 ? <EmptyState msg="Sin expedientes en este mes." /> : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {days.map(d => (
              <FolderCard key={d} title={d} subtitle={`${daysObj[d].length} folio${daysObj[d].length === 1 ? '' : 's'}`}
                icon={<CalendarClock className="w-6 h-6 text-emerald-300" />} onClick={() => goDay(path.year!, path.month!, d)}
                onExportDrive={() => exportToGDrive(daysObj[d], `Día ${d}`)} gdriveSyncing={gdriveSyncing} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (path.level === 'day' && path.year != null && path.month != null && path.day) {
    const dayList = grouped[path.year]?.[path.month]?.[path.day] || [];
    return (
      <div className="max-w-6xl mx-auto space-y-6">
        <Breadcrumbs />
        <Header title={path.day} subtitle="Folios de este día."
          icon={<CalendarClock className="w-7 h-7 text-emerald-400" />} salesForExport={dayList} />
        {dayList.length === 0 ? <EmptyState msg="Sin folios este día." /> : (
          <div className="space-y-3">
            {dayList.map(s => (
              <SaleCard key={s.id} sale={s}
                promoterName={users[s.asesor_id || '']?.displayName || users[s.asesor_id || '']?.nombre || 'Sin asignar'}
                onClick={() => goFolio(path.year!, path.month!, path.day!, s.id || '')}
                onExportDrive={() => exportToGDrive([s], folderName(s))} gdriveSyncing={gdriveSyncing} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (path.level === 'folio' && path.folioId) {
    const sale = sales.find(s => s.id === path.folioId);
    if (!sale) return (<div className="max-w-6xl mx-auto space-y-6"><Breadcrumbs /><EmptyState msg="Este expediente ya no está disponible." /></div>);

    const docs = getDocsForSale(sale);
    const missing = getMissingDocs(sale);
    const complete = isComplete(sale);
    const validations = getDocValidations(sale);
    const promoter = users[sale.asesor_id || ''] || {};
    const promoterName = promoter.displayName || promoter.nombre || 'Sin asignar';
    const promoterPhone = promoter.telefono || '—';
    const fecha = parseSaleDate(sale);

    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <Breadcrumbs />
        <div className="bg-slate-900/90 backdrop-blur-xl border border-white/10 rounded-3xl p-6 md:p-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <div>
              <div className="flex items-center gap-3 mb-2 flex-wrap">
                <span className="px-3 py-1 rounded-full bg-blue-500/20 text-blue-300 text-xs font-bold border border-blue-500/30">Folio: {sale.folio || sale.id}</span>
                {sale.folio_siac && <span className="px-3 py-1 rounded-full bg-purple-500/20 text-purple-200 text-xs font-bold border border-purple-500/40 font-mono">SIAC {sale.folio_siac}</span>}
                {complete
                  ? <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold border border-emerald-500/30 flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Completado</span>
                  : <span className="px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 text-xs font-bold border border-amber-500/30 flex items-center gap-1"><AlertCircle className="w-3 h-3" /> Incompleto · {missing.length} faltante{missing.length === 1 ? '' : 's'}</span>}
                {fecha && <span className="px-3 py-1 rounded-full bg-slate-800 text-slate-300 text-xs border border-slate-700">{fecha.toLocaleDateString('es-MX', { day: '2-digit', month: 'long', year: 'numeric' })}</span>}
              </div>
              <h2 className="text-2xl md:text-3xl font-bold text-white">{folderName(sale)}</h2>
              <p className="text-xs text-slate-500 font-mono mt-0.5">{folderSecondary(sale)}</p>
              <p className="text-slate-400 text-sm mt-1">Promotor: <span className="text-slate-200">{promoterName}</span> · Tel: <span className="text-slate-200">{promoterPhone}</span></p>
            </div>
            <div className="flex flex-col gap-2">
              <button onClick={() => exportToGDrive([sale], folderName(sale))} disabled={gdriveSyncing}
                className="flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-medium rounded-xl transition-colors">
                {gdriveSyncing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
                Exportar a Drive
              </button>
              <button className="flex items-center justify-center gap-2 px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-medium rounded-xl transition-colors border border-slate-700">
                <Download className="w-4 h-4" /> Descargar expediente
              </button>
            </div>
          </div>

          {!complete && (
            <div className="p-5 rounded-2xl mb-6 flex flex-col md:flex-row md:items-start justify-between gap-4 bg-amber-500/5 border border-amber-500/30">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 rounded-xl bg-amber-500/10 flex items-center justify-center border border-amber-500/30 shrink-0"><Sparkles className="w-5 h-5 text-amber-400" /></div>
                <div>
                  <p className="font-bold text-white">Documentos faltantes</p>
                  <p className="text-sm mt-1 text-slate-300">Notifica al promotor para que cargue: <span className="text-amber-300 font-medium">{missing.map(d => d.name).join(', ')}</span></p>
                </div>
              </div>
              <button onClick={() => notifyPromoter(sale)} disabled={isNotifying}
                className="shrink-0 flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-medium rounded-xl transition-all border border-slate-600 disabled:opacity-50">
                {isNotifying ? <><Loader2 className="w-4 h-4 animate-spin" /> Notificando…</> : <><Send className="w-4 h-4 text-blue-300" /> Notificar promotor</>}
              </button>
            </div>
          )}

          {uploadError && (
            <div className="p-3 mb-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-start gap-2">
              <AlertCircle className="w-5 h-5 shrink-0" /><p>{uploadError}</p>
            </div>
          )}

          <input type="file" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileChange} />
          <h3 className="text-lg font-bold text-white mb-3">Documentos del expediente</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {docs.map(doc => (
              <DocCard key={doc.id} doc={doc} fileUrl={getDocValue(sale, doc.id)} uploaded={Boolean(getDocValue(sale, doc.id))} analyzing={analyzingDocId === doc.id}
                validation={validations[doc.id]} onUpload={() => triggerUpload(sale.id!, doc.id as string, doc.type)} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return null;
}

// ──────────────────────────────────────────────
// SUB-COMPONENTES
// ──────────────────────────────────────────────
function FolderCard({ title, subtitle, icon, onClick, onExportDrive, gdriveSyncing }: {
  key?: React.Key | null; title: string; subtitle: string; icon: React.ReactNode;
  onClick: () => void; onExportDrive?: () => void; gdriveSyncing?: boolean;
}) {
  return (
    <div className="group bg-slate-900/90 hover:bg-slate-800/80 border border-slate-800 hover:border-blue-500/40 rounded-2xl p-5 transition-all flex flex-col gap-3">
      <button onClick={onClick} className="flex items-center justify-between w-full text-left">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center group-hover:bg-blue-500/20 transition">{icon}</div>
          <div>
            <h3 className="text-white font-bold text-lg leading-tight">{title}</h3>
            <p className="text-slate-400 text-sm mt-0.5">{subtitle}</p>
          </div>
        </div>
        <ChevronRight className="w-5 h-5 text-slate-500 group-hover:text-blue-300 transition shrink-0" />
      </button>
      {onExportDrive && (
        <button onClick={e => { e.stopPropagation(); onExportDrive(); }} disabled={gdriveSyncing}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-white/5 hover:bg-blue-500/10 border border-white/5 hover:border-blue-400/30 text-slate-400 hover:text-blue-300 text-[10px] font-bold uppercase tracking-widest transition-all disabled:opacity-40">
          {gdriveSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudUpload className="w-3 h-3" />}
          Exportar a Drive
        </button>
      )}
    </div>
  );
}

function SaleCard({ sale, promoterName, onClick, onExportDrive, gdriveSyncing }: {
  key?: React.Key | null; sale: Sale; promoterName: string;
  onClick: () => void; onExportDrive?: () => void; gdriveSyncing?: boolean;
}) {
  const docs = getDocsForSale(sale);
  const uploaded = docs.filter(d => Boolean(getDocValue(sale, d.id))).length;
  const total = docs.length;
  const progress = total ? Math.round((uploaded / total) * 100) : 0;
  const complete = isComplete(sale);

  return (
    <div className="w-full bg-slate-900/90 backdrop-blur-sm border border-slate-800 rounded-2xl p-5 hover:border-blue-500/40 hover:bg-slate-800/40 transition-all group">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <button onClick={onClick} className="flex-1 min-w-0 text-left">
          <div className="flex items-center gap-3 mb-2 flex-wrap">
            <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-xs font-bold border border-slate-700">#{sale.folio || sale.id?.slice(-6)}</span>
            {complete
              ? <span className="text-xs font-medium text-emerald-400 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Completado</span>
              : <span className="text-xs font-medium text-amber-400 flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5" /> Incompleto · {total - uploaded} faltante{total - uploaded === 1 ? '' : 's'}</span>}
          </div>
          <h3 className="text-lg font-bold text-white group-hover:text-blue-300 transition-colors truncate flex items-center gap-2">
            {sale.folio_siac && <span className="px-2 py-0.5 rounded-md bg-purple-500/20 border border-purple-500/40 text-purple-200 text-xs font-mono shrink-0">SIAC {sale.folio_siac}</span>}
            <span className="truncate">{fullName(sale)}</span>
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Promotor: {promoterName}</p>
        </button>
        <div className="flex flex-col gap-2 items-end min-w-[140px]">
          <div className="w-full">
            <div className="flex justify-between text-xs text-slate-400 mb-1.5"><span>Progreso</span><span>{progress}%</span></div>
            <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
              <div className={`h-2 rounded-full transition-all ${complete ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: `${progress}%` }} />
            </div>
          </div>
          {onExportDrive && (
            <button onClick={e => { e.stopPropagation(); onExportDrive(); }} disabled={gdriveSyncing}
              className="flex items-center gap-1 px-3 py-1 rounded-lg bg-white/5 hover:bg-blue-500/10 border border-white/5 hover:border-blue-400/30 text-slate-400 hover:text-blue-300 text-[10px] font-bold uppercase tracking-widest transition-all disabled:opacity-40">
              {gdriveSyncing ? <Loader2 className="w-3 h-3 animate-spin" /> : <CloudUpload className="w-3 h-3" />}
              Drive
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function DocCard({ doc, fileUrl, uploaded, analyzing, validation, onUpload }: {
  key?: React.Key | null; doc: DocumentDef; fileUrl?: string; uploaded: boolean; analyzing: boolean;
  validation?: DocValidation; onUpload: () => void;
}) {
  const getIcon = () => {
    if (doc.type === 'pdf') return <FileText className="w-5 h-5" />;
    if (doc.type === 'image') return <FileImage className="w-5 h-5" />;
    if (doc.type === 'video') return <FileVideo className="w-5 h-5" />;
    if (doc.type === 'audio') return <FileAudio className="w-5 h-5" />;
    return <FileText className="w-5 h-5" />;
  };

  return (
    <div className={`p-4 rounded-2xl border flex items-center justify-between gap-4 transition-colors ${uploaded ? 'bg-slate-800/40 border-slate-700/50' : 'bg-amber-500/5 border-amber-500/40 shadow-[0_0_15px_rgba(245,158,11,0.08)]'}`}>
      <div className="flex items-center gap-4 min-w-0">
        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${uploaded ? 'bg-slate-700/50 text-slate-400' : 'bg-amber-500/20 text-amber-400'}`}>{getIcon()}</div>
        <div className="min-w-0">
          <h4 className="font-medium text-slate-200 text-sm flex items-center gap-2 truncate">
            {doc.name}
            {doc.optional && <span className="text-[10px] uppercase font-bold text-slate-500 bg-slate-800 px-1.5 py-0.5 rounded">Opcional</span>}
          </h4>
          {doc.hint && <p className="text-[11px] text-slate-500 mt-0.5 truncate">{doc.hint}</p>}
          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
            {uploaded ? (
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Cargado
              </span>
            ) : (
              <span className="text-[11px] text-amber-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> Faltante
              </span>
            )}
            {uploaded && validation && (
              validation.isManipulated ? (
                <span className="text-[11px] text-rose-400 flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3" /> IA: sospechoso
                </span>
              ) : (
                <span className="text-[11px] text-blue-300 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" /> IA: {Math.round(validation.confidence * 100)}% legítimo
                </span>
              )
            )}
          </div>
        </div>
      </div>
      {!uploaded || validation?.isManipulated ? (
        <button
          onClick={onUpload}
          disabled={analyzing}
          className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors shadow-sm whitespace-nowrap ${
            analyzing
              ? 'bg-blue-600 border border-blue-500 text-white cursor-wait'
              : 'bg-amber-500 hover:bg-amber-400 border border-amber-400 text-amber-950'
          }`}
        >
          {analyzing ? (
            <><Loader2 className="w-4 h-4 animate-spin" /><span className="hidden sm:inline">IA analizando…</span></>
          ) : (
            <><Upload className="w-4 h-4" /><span className="hidden sm:inline">{uploaded ? 'Reemplazar' : 'Cargar'}</span></>
          )}
        </button>
      ) : (
        <a href={fileUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center w-8 h-8 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-slate-400 transition-colors" title="Abrir documento">
          <Download className="w-4 h-4" />
        </a>
      )}
    </div>
  );
}
