import React, { useState, useEffect, useCallback } from 'react';
import {
  Bot, Zap, BrainCircuit, Play, Square, RefreshCw,
  Activity, MessageSquare, Plus, Send, User, Info,
  Key, CheckCircle2, XCircle, Loader2, Database, Globe2, Trash2,
} from 'lucide-react';

interface AgentStatus {
  active: boolean;
  lastRun: string | null;
  processed: number;
  errors: number;
}
interface AgentState {
  capturista: AgentStatus;
  archivero: AgentStatus;
  consultor: AgentStatus;
  validador: AgentStatus;
  operativo?: AgentStatus;
  habilidades?: AgentStatus;
  clientes?: AgentStatus;
}
interface ChannelMsg {
  id: string;
  from: string;
  fromName: string;
  body: string;
  timestamp: number;
  isGroup: boolean;
  channel: 'whatsapp' | 'telegram';
}
interface TgStatus {
  status: 'disconnected' | 'polling' | 'error';
  error: string | null;
  botToken: string | null;
}
interface ClientFlow {
  id: string;
  name: string;
  trigger: string;
  steps: string;
  active: number;
}
interface KnowledgeItem {
  id: string;
  title: string;
  content: string;
  tags?: string | null;
  source_url?: string | null;
}

const AGENT_META = [
  {
    id: 'operativo',
    name: 'Agente Operativo',
    desc: 'Gestiona el flujo operativo completo: captura ventas, consulta folios SIAC, revisa mensajes y apoya seguimiento desde WhatsApp, Telegram y la app.',
    icon: Zap,
    color: 'emerald',
    channels: ['WhatsApp', 'Telegram', 'App'],
    hint: 'Hace el trabajo diario: registrar ventas, revisar folios, responder consultas y mover capturas al seguimiento.',
  },
  {
    id: 'habilidades',
    name: 'Agente de Habilidades',
    desc: 'Concentra las habilidades especiales: lectura de documentos, memoria, validaciones, reglas, aprendizaje y automatizaciones configurables.',
    icon: BrainCircuit,
    color: 'purple',
    channels: ['OCR', 'SIAC', 'Llamadas', 'Reglas'],
    hint: 'Sus habilidades se usan por el agente operativo: OCR, validación, memoria del cliente, reglas y revisión de inconsistencias.',
  },
  {
    id: 'clientes',
    name: 'Agente Clientes Nuevos',
    desc: 'Responde dudas de clientes nuevos, usa flujos automáticos, consulta la base de datos y puede investigar en la red si no sabe algo.',
    icon: MessageSquare,
    color: 'blue',
    channels: ['Chat', 'Base de datos', 'Web', 'Flujos'],
    hint: 'Crea disparadores como "quiero contratar", "requisitos" o "paquetes". Si no encuentra respuesta local y la red está activa, investiga y responde con una nota de validación.',
  },
] as const;

const C: Record<string, { bg: string; border: string; text: string; glow: string; dot: string }> = {
  emerald: { bg: 'bg-emerald-400/10', border: 'border-emerald-400/30', text: 'text-emerald-400', glow: 'shadow-[0_0_12px_rgba(52,211,153,0.25)]', dot: 'bg-emerald-400' },
  blue:    { bg: 'bg-blue-400/10',    border: 'border-blue-400/30',    text: 'text-blue-400',    glow: 'shadow-[0_0_12px_rgba(96,165,250,0.25)]',  dot: 'bg-blue-400' },
  purple:  { bg: 'bg-purple-400/10',  border: 'border-purple-400/30',  text: 'text-purple-400',  glow: 'shadow-[0_0_12px_rgba(192,132,252,0.25)]', dot: 'bg-purple-400' },
  yellow:  { bg: 'bg-yellow-400/10',  border: 'border-yellow-400/30',  text: 'text-yellow-400',  glow: 'shadow-[0_0_12px_rgba(250,204,21,0.25)]',  dot: 'bg-yellow-400' },
};

function timeAgo(iso: string | null) {
  if (!iso) return 'Nunca';
  const d = Date.now() - new Date(iso).getTime();
  if (d < 60_000) return 'hace unos segundos';
  if (d < 3_600_000) return `hace ${Math.floor(d / 60_000)} min`;
  return `hace ${Math.floor(d / 3_600_000)} h`;
}

function getAuthHeaders(json = false): HeadersInit {
  const headers: Record<string, string> = json ? { 'Content-Type': 'application/json' } : {};
  try {
    const session = JSON.parse(localStorage.getItem('hd_session') || '{}');
    const token = session?.token || localStorage.getItem('hd_auth_token');
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {}
  return headers;
}

async function hubFetch(path: string, options: RequestInit = {}) {
  const hasBody = options.body != null;
  const res = await fetch(path, {
    ...options,
    headers: {
      ...getAuthHeaders(hasBody),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Error ${res.status}`);
  }
  return res;
}

export default function AgentHubView() {
  const [agents, setAgents] = useState<AgentState | null>(null);
  const [messages, setMessages] = useState<ChannelMsg[]>([]);
  const [tgStatus, setTgStatus] = useState<TgStatus>({ status: 'disconnected', error: null, botToken: null });
  const [flows, setFlows] = useState<ClientFlow[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeItem[]>([]);
  const [webAccess, setWebAccess] = useState(false);
  const [loading, setLoading] = useState<Record<string, boolean>>({});
  const [tab, setTab] = useState<'agents' | 'clientes' | 'telegram' | 'messages' | 'manual'>('agents');
  const [tgToken, setTgToken] = useState('');
  const [tgConnecting, setTgConnecting] = useState(false);
  const [manual, setManual] = useState({ nombres: '', telefono: '', plan: '', canal: 'app' });
  const [flowForm, setFlowForm] = useState({ name: '', trigger: '', steps: '' });
  const [knowledgeForm, setKnowledgeForm] = useState({ title: '', content: '', tags: '', source_url: '' });
  const [chatInput, setChatInput] = useState('');
  const [chatResult, setChatResult] = useState<{ answer: string; source?: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const pop = (msg: string) => { setToast(msg); setTimeout(() => setToast(null), 3500); };

  const loadAll = useCallback(async () => {
    try {
      const [ar, mr, tgr, fr, kr, sr] = await Promise.all([
        hubFetch('/api/agents/status'),
        hubFetch('/api/channels/messages'),
        hubFetch('/api/telegram/status'),
        hubFetch('/api/client-agent/flows'),
        hubFetch('/api/client-agent/knowledge'),
        hubFetch('/api/client-agent/settings'),
      ]);
      if (ar.ok) setAgents(await ar.json());
      if (mr.ok) setMessages((await mr.json()).reverse());
      if (tgr.ok) setTgStatus(await tgr.json());
      if (fr.ok) setFlows(await fr.json());
      if (kr.ok) setKnowledge(await kr.json());
      if (sr.ok) setWebAccess((await sr.json()).webAccess);
    } catch (err: any) {
      pop(err.message || 'No se pudo cargar el Hub de Agentes');
    }
  }, []);

  useEffect(() => {
    loadAll();
    const t = setInterval(loadAll, 10_000);
    return () => clearInterval(t);
  }, [loadAll]);

  const toggleAgent = async (id: string) => {
    setLoading(l => ({ ...l, [id]: true }));
    try {
      const r = await hubFetch(`/api/agents/${id}/toggle`, { method: 'POST' });
      if (r.ok) { await loadAll(); pop(`Agente ${id} ${agents?.[id as keyof AgentState]?.active ? 'detenido' : 'activado'}`); }
    } catch (err: any) {
      pop(err.message || 'No se pudo cambiar el agente');
    } finally { setLoading(l => ({ ...l, [id]: false })); }
  };

  const runAgent = async (id: string) => {
    setLoading(l => ({ ...l, [`r_${id}`]: true }));
    try {
      const r = await hubFetch(`/api/agents/${id}/run`, { method: 'POST' });
      if (r.ok) { await loadAll(); pop(`✅ Agente ${id} ejecutado`); }
    } catch (err: any) {
      pop(err.message || 'No se pudo ejecutar el agente');
    } finally { setLoading(l => ({ ...l, [`r_${id}`]: false })); }
  };

  const connectTelegram = async () => {
    if (!tgToken.trim()) { pop('Ingresa el token del bot'); return; }
    setTgConnecting(true);
    try {
      const r = await hubFetch('/api/telegram/init', {
        method: 'POST',
        body: JSON.stringify({ token: tgToken.trim() }),
      });
      const d = await r.json();
      if (d.ok) { pop(`✅ Telegram conectado como @${d.botName}`); setTgToken(''); await loadAll(); }
      else pop(`❌ ${d.error}`);
    } catch (err: any) {
      pop(err.message || 'No se pudo conectar Telegram');
    } finally { setTgConnecting(false); }
  };

  const disconnectTelegram = async () => {
    try {
      await hubFetch('/api/telegram/stop', { method: 'POST' });
      pop('Telegram desconectado');
      await loadAll();
    } catch (err: any) {
      pop(err.message || 'No se pudo desconectar Telegram');
    }
  };

  const saveManual = async () => {
    if (!manual.nombres || !manual.telefono) { pop('Nombre y teléfono son requeridos'); return; }
    try {
      const r = await hubFetch('/api/ventas', {
        method: 'POST',
        body: JSON.stringify({
          asesor_id: 'manual_hub', asesor_nombre: 'Captura Manual',
          nombres: manual.nombres, telefono: manual.telefono,
          plan: manual.plan || null, status: 'pendiente',
          notas: `Canal: ${manual.canal}`,
          fecha_solicitud: new Date().toISOString().split('T')[0],
        }),
      });
      if (r.ok) { setManual({ nombres: '', telefono: '', plan: '', canal: 'app' }); pop('✅ Venta guardada'); }
    } catch (err: any) {
      pop(err.message || 'No se pudo guardar la venta');
    }
  };

  const saveFlow = async () => {
    if (!flowForm.name.trim() || !flowForm.trigger.trim()) { pop('Nombre y disparador son requeridos'); return; }
    const steps = flowForm.steps.split('\n').map(s => s.trim()).filter(Boolean).map(text => ({ text }));
    try {
      await hubFetch('/api/client-agent/flows', {
        method: 'POST',
        body: JSON.stringify({ name: flowForm.name, trigger: flowForm.trigger, steps }),
      });
      setFlowForm({ name: '', trigger: '', steps: '' });
      await loadAll();
      pop('Flujo automático creado');
    } catch (err: any) {
      pop(err.message || 'No se pudo crear el flujo');
    }
  };

  const toggleFlow = async (flow: ClientFlow) => {
    try {
      await hubFetch(`/api/client-agent/flows/${flow.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: !flow.active }),
      });
      await loadAll();
    } catch (err: any) {
      pop(err.message || 'No se pudo actualizar el flujo');
    }
  };

  const deleteFlow = async (id: string) => {
    try {
      await hubFetch(`/api/client-agent/flows/${id}`, { method: 'DELETE' });
      await loadAll();
      pop('Flujo eliminado');
    } catch (err: any) {
      pop(err.message || 'No se pudo eliminar el flujo');
    }
  };

  const saveKnowledge = async () => {
    if (!knowledgeForm.title.trim() || !knowledgeForm.content.trim()) { pop('Título y contenido son requeridos'); return; }
    try {
      await hubFetch('/api/client-agent/knowledge', {
        method: 'POST',
        body: JSON.stringify(knowledgeForm),
      });
      setKnowledgeForm({ title: '', content: '', tags: '', source_url: '' });
      await loadAll();
      pop('Dato agregado a la base del agente');
    } catch (err: any) {
      pop(err.message || 'No se pudo guardar el dato');
    }
  };

  const deleteKnowledge = async (id: string) => {
    try {
      await hubFetch(`/api/client-agent/knowledge/${id}`, { method: 'DELETE' });
      await loadAll();
      pop('Dato eliminado');
    } catch (err: any) {
      pop(err.message || 'No se pudo eliminar el dato');
    }
  };

  const updateWebAccess = async (next: boolean) => {
    try {
      await hubFetch('/api/client-agent/settings', {
        method: 'PUT',
        body: JSON.stringify({ webAccess: next }),
      });
      setWebAccess(next);
      pop(next ? 'Acceso a red activado' : 'Acceso a red desactivado');
    } catch (err: any) {
      pop(err.message || 'No se pudo cambiar el acceso a red');
    }
  };

  const testClientAgent = async () => {
    if (!chatInput.trim()) return;
    setLoading(l => ({ ...l, client_chat: true }));
    try {
      const r = await hubFetch('/api/client-agent/chat', {
        method: 'POST',
        body: JSON.stringify({ message: chatInput, channel: 'app' }),
      });
      setChatResult(await r.json());
    } catch (err: any) {
      pop(err.message || 'No se pudo probar el agente');
    } finally {
      setLoading(l => ({ ...l, client_chat: false }));
    }
  };

  const agentList = AGENT_META.map(m => ({
    ...m,
    status: agents?.[m.id as keyof AgentState] ?? { active: false, lastRun: null, processed: 0, errors: 0 },
  }));

  const TABS = [
    { id: 'agents', label: 'Agentes' },
    { id: 'clientes', label: 'Clientes IA' },
    { id: 'telegram', label: `Telegram${tgStatus.status === 'polling' ? ' 🟢' : ' ⚪'}` },
    { id: 'messages', label: `Mensajes (${messages.length})` },
    { id: 'manual', label: 'Captura Manual' },
  ] as const;

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-3">
            <Bot className="w-7 h-7 text-purple-400 drop-shadow-[0_0_8px_rgba(192,132,252,0.6)]" />
            Hub de Agentes Autónomos
          </h1>
          <p className="text-slate-500 text-xs mt-1 uppercase tracking-widest">
            2 agentes · Operativo · Habilidades
          </p>
        </div>
        <button onClick={loadAll} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-700 text-slate-400 hover:text-white hover:border-slate-500 transition-all text-xs font-bold uppercase tracking-widest">
          <RefreshCw className="w-3.5 h-3.5" /> Actualizar
        </button>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-slate-800">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-4 py-2.5 text-[11px] font-bold uppercase tracking-widest transition-all border-b-2 -mb-px ${
              tab === t.id ? 'border-purple-400 text-purple-400' : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── AGENTS ── */}
      {tab === 'agents' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {agentList.map(a => {
            const c = C[a.color];
            const Icon = a.icon;
            const on = a.status.active;
            return (
              <div key={a.id} className={`bg-[#0a0d14] rounded-2xl border ${c.border} p-5 space-y-4 transition-all ${on ? c.glow : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl ${c.bg} ${c.border} border flex items-center justify-center`}>
                      <Icon className={`w-5 h-5 ${c.text}`} />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-white">{a.name}</p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <div className={`w-1.5 h-1.5 rounded-full ${on ? c.dot + ' animate-pulse' : 'bg-slate-600'}`} />
                        <span className={`text-[9px] uppercase font-bold tracking-widest ${on ? c.text : 'text-slate-500'}`}>
                          {on ? 'ACTIVO' : 'INACTIVO'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => toggleAgent(a.id)}
                    disabled={loading[a.id]}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest border transition-all ${
                      on ? 'bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/20'
                         : `${c.bg} ${c.border} ${c.text} hover:opacity-90`
                    }`}
                  >
                    {on ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    {on ? 'Detener' : 'Activar'}
                  </button>
                </div>

                <p className="text-slate-400 text-xs leading-relaxed">{a.desc}</p>

                <div className="flex flex-wrap gap-1.5">
                  {a.channels.map(ch => (
                    <span key={ch} className={`px-2 py-0.5 rounded-full ${c.bg} ${c.text} text-[9px] font-bold uppercase tracking-widest border ${c.border}`}>{ch}</span>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-800">
                  <div className="text-center">
                    <p className="text-lg font-bold text-white">{a.status.processed}</p>
                    <p className="text-[9px] text-slate-500 uppercase tracking-widest">Procesados</p>
                  </div>
                  <div className="text-center">
                    <p className="text-lg font-bold text-rose-400">{a.status.errors}</p>
                    <p className="text-[9px] text-slate-500 uppercase tracking-widest">Errores</p>
                  </div>
                  <div className="text-center">
                    <p className="text-xs font-bold text-slate-300">{timeAgo(a.status.lastRun)}</p>
                    <p className="text-[9px] text-slate-500 uppercase tracking-widest">Última vez</p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={() => runAgent(a.id)}
                    disabled={loading[`r_${a.id}`]}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-slate-400 hover:text-white hover:border-slate-500 text-[10px] font-bold uppercase tracking-widest transition-all"
                  >
                    <Activity className="w-3 h-3" /> Ejecutar ahora
                  </button>
                  <div className="group relative">
                    <Info className="w-4 h-4 text-slate-600 hover:text-slate-400 cursor-help" />
                    <div className="absolute right-0 bottom-6 w-64 bg-slate-900 border border-slate-700 rounded-xl p-3 text-[10px] text-slate-300 leading-relaxed whitespace-pre-line hidden group-hover:block z-50 shadow-xl">
                      {a.hint}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── CLIENTES IA ── */}
      {tab === 'clientes' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-4">
            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Globe2 className="w-4 h-4 text-blue-400" /> Acceso a red
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">Si el agente no sabe algo, puede investigar en internet y marcar la respuesta como validable.</p>
                </div>
                <button
                  onClick={() => updateWebAccess(!webAccess)}
                  className={`px-3 py-2 rounded-xl border text-[10px] font-bold uppercase tracking-widest transition-all ${
                    webAccess ? 'bg-blue-500/10 border-blue-500/30 text-blue-400' : 'border-slate-700 text-slate-500 hover:text-white'
                  }`}
                >
                  {webAccess ? 'Red activa' : 'Red apagada'}
                </button>
              </div>
            </div>

            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-emerald-400" /> Crear flujo automático
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Nombre del flujo</label>
                  <input value={flowForm.name} onChange={e => setFlowForm(s => ({ ...s, name: e.target.value }))}
                    placeholder="Bienvenida cliente nuevo"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40" />
                </div>
                <div>
                  <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Disparador</label>
                  <input value={flowForm.trigger} onChange={e => setFlowForm(s => ({ ...s, trigger: e.target.value }))}
                    placeholder="quiero contratar"
                    className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40" />
                </div>
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Pasos del flujo, uno por línea</label>
                <textarea value={flowForm.steps} onChange={e => setFlowForm(s => ({ ...s, steps: e.target.value }))}
                  rows={5}
                  placeholder={'Hola, te ayudo con tu contratación.\nCompárteme nombre completo, teléfono y domicilio.\nEstos son los documentos requeridos: INE o CURP, comprobante y video firma.'}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 resize-none" />
              </div>
              <button onClick={saveFlow}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-bold text-xs uppercase tracking-widest hover:bg-emerald-500/20 transition-all">
                <Plus className="w-4 h-4" /> Crear flujo
              </button>
            </div>

            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Flujos configurados</h3>
              {flows.length === 0 ? (
                <p className="text-xs text-slate-500">Todavía no hay flujos. Crea uno con un disparador como "requisitos" o "portabilidad".</p>
              ) : flows.map(flow => {
                let steps: any[] = [];
                try { steps = JSON.parse(flow.steps || '[]'); } catch {}
                return (
                  <div key={flow.id} className="rounded-xl border border-slate-800 bg-black/20 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">{flow.name}</p>
                        <p className="text-[10px] text-blue-300 font-mono">Disparador: {flow.trigger}</p>
                      </div>
                      <div className="flex gap-1">
                        <button onClick={() => toggleFlow(flow)}
                          className={`px-2 py-1 rounded-lg border text-[9px] font-bold uppercase ${
                            flow.active ? 'border-emerald-500/30 text-emerald-400 bg-emerald-500/10' : 'border-slate-700 text-slate-500'
                          }`}>
                          {flow.active ? 'Activo' : 'Pausado'}
                        </button>
                        <button onClick={() => deleteFlow(flow.id)} className="p-1.5 rounded-lg border border-rose-500/20 text-rose-400 hover:bg-rose-500/10">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500">{steps.length} pasos automáticos</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4">
            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-purple-400" /> Base de datos del agente
              </h3>
              <div>
                <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Título</label>
                <input value={knowledgeForm.title} onChange={e => setKnowledgeForm(s => ({ ...s, title: e.target.value }))}
                  placeholder="Requisitos para cliente nuevo"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40" />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Contenido</label>
                <textarea value={knowledgeForm.content} onChange={e => setKnowledgeForm(s => ({ ...s, content: e.target.value }))}
                  rows={4}
                  placeholder="El cliente debe enviar INE o CURP, comprobante de domicilio CFE/Izzi/Total Play o autorización, formato firmado, folio SIAC, audio y video firma."
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40 resize-none" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input value={knowledgeForm.tags} onChange={e => setKnowledgeForm(s => ({ ...s, tags: e.target.value }))}
                  placeholder="tags: documentos, requisitos"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40" />
                <input value={knowledgeForm.source_url} onChange={e => setKnowledgeForm(s => ({ ...s, source_url: e.target.value }))}
                  placeholder="URL fuente opcional"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40" />
              </div>
              <button onClick={saveKnowledge}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 text-purple-400 font-bold text-xs uppercase tracking-widest hover:bg-purple-500/20 transition-all">
                <Plus className="w-4 h-4" /> Agregar dato
              </button>
            </div>

            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Conocimiento guardado</h3>
              {knowledge.length === 0 ? (
                <p className="text-xs text-slate-500">La base del agente está vacía. Agrega reglas, paquetes, requisitos, objeciones y respuestas frecuentes.</p>
              ) : knowledge.slice(0, 6).map(item => (
                <div key={item.id} className="rounded-xl border border-slate-800 bg-black/20 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-white">{item.title}</p>
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-3">{item.content}</p>
                      {item.tags && <p className="text-[9px] text-purple-300 mt-2 uppercase tracking-widest">{item.tags}</p>}
                    </div>
                    <button onClick={() => deleteKnowledge(item.id)} className="p-1.5 rounded-lg border border-rose-500/20 text-rose-400 hover:bg-rose-500/10 flex-shrink-0">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-cyan-400" /> Probar asistente
              </h3>
              <div className="flex gap-2">
                <input value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && testClientAgent()}
                  placeholder="Pregunta del cliente..."
                  className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/40" />
                <button onClick={testClientAgent} disabled={loading.client_chat}
                  className="px-4 py-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 font-bold text-xs uppercase tracking-widest hover:bg-cyan-500/20 transition-all disabled:opacity-50">
                  {loading.client_chat ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                </button>
              </div>
              {chatResult && (
                <div className="rounded-xl border border-cyan-500/20 bg-cyan-500/5 p-3">
                  <p className="text-[9px] text-cyan-300 uppercase font-bold tracking-widest mb-2">Fuente: {chatResult.source || 'agente'}</p>
                  <p className="text-xs text-slate-200 whitespace-pre-line leading-relaxed">{chatResult.answer}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── TELEGRAM CONFIG ── */}
      {tab === 'telegram' && (
        <div className="space-y-4 max-w-lg">
          {/* Estado actual */}
          <div className={`rounded-2xl border p-5 space-y-3 ${
            tgStatus.status === 'polling' ? 'bg-blue-400/5 border-blue-400/30' :
            tgStatus.status === 'error'   ? 'bg-rose-400/5 border-rose-400/30' :
                                            'bg-[#0a0d14] border-slate-800'
          }`}>
            <div className="flex items-center gap-3">
              <div className={`w-2.5 h-2.5 rounded-full ${
                tgStatus.status === 'polling' ? 'bg-blue-400 animate-pulse shadow-[0_0_8px_rgba(96,165,250,0.8)]' :
                tgStatus.status === 'error'   ? 'bg-rose-400' : 'bg-slate-600'
              }`} />
              <span className="font-bold text-sm text-white uppercase tracking-widest">
                Telegram — {tgStatus.status === 'polling' ? 'CONECTADO' : tgStatus.status === 'error' ? 'ERROR' : 'DESCONECTADO'}
              </span>
            </div>
            {tgStatus.status === 'polling' && (
              <>
                <p className="text-xs text-blue-300">✅ Bot activo y escuchando mensajes en tiempo real.</p>
                <p className="text-[10px] text-slate-500">Los agentes Capturista y Consultor procesan mensajes entrantes inmediatamente.</p>
                <button
                  onClick={disconnectTelegram}
                  className="flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold uppercase tracking-widest hover:bg-rose-500/20 transition-all"
                >
                  <XCircle className="w-4 h-4" /> Desconectar bot
                </button>
              </>
            )}
            {tgStatus.status === 'error' && (
              <p className="text-xs text-rose-300">⚠️ {tgStatus.error}</p>
            )}
            {tgStatus.status === 'disconnected' && (
              <p className="text-xs text-slate-400">Configura el token del bot para activar el canal Telegram.</p>
            )}
          </div>

          {/* Formulario de conexión */}
          {tgStatus.status !== 'polling' && (
            <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Key className="w-4 h-4 text-blue-400" /> Conectar Bot de Telegram
              </h3>

              <div className="bg-slate-900 border border-slate-700 rounded-xl p-3 space-y-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Cómo obtener el token</p>
                <ol className="text-[11px] text-slate-300 space-y-1 list-decimal list-inside">
                  <li>Abre Telegram y busca <span className="font-mono text-blue-300">@BotFather</span></li>
                  <li>Envía <span className="font-mono text-yellow-300">/newbot</span> y sigue las instrucciones</li>
                  <li>Copia el token que te da y pégalo aquí</li>
                </ol>
              </div>

              <div>
                <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">Bot Token *</label>
                <input
                  value={tgToken}
                  onChange={e => setTgToken(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && connectTelegram()}
                  placeholder="123456789:ABCdef..."
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white font-mono placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                />
              </div>

              <button
                onClick={connectTelegram}
                disabled={tgConnecting || !tgToken.trim()}
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-400 font-bold text-xs uppercase tracking-widest hover:bg-blue-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {tgConnecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                {tgConnecting ? 'Verificando token…' : 'Conectar Telegram'}
              </button>
            </div>
          )}

          {/* Comandos disponibles */}
          <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-5 space-y-3">
            <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Comandos que entiende el bot</h3>
            <div className="space-y-2">
              {[
                { cmd: 'folio 123456', desc: 'Consultar estatus de un folio SIAC (Agente Consultor)' },
                { cmd: 'consulta 123456', desc: 'Alternativa para consultar folio' },
                { cmd: 'Nombre: Juan\nTel: 5551234567\nPlan: Internet', desc: 'Registrar venta (Agente Capturista)' },
              ].map(({ cmd, desc }) => (
                <div key={cmd} className="flex gap-3 items-start">
                  <code className="text-[10px] bg-slate-800 text-cyan-300 px-2 py-1 rounded font-mono whitespace-pre flex-shrink-0">{cmd}</code>
                  <p className="text-[10px] text-slate-400 mt-1">{desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── MESSAGES ── */}
      {tab === 'messages' && (
        <div className="space-y-2">
          {messages.length === 0 ? (
            <div className="text-center py-16 text-slate-500">
              <MessageSquare className="w-12 h-12 mx-auto mb-4 opacity-20" />
              <p className="font-mono text-sm uppercase tracking-widest">Sin mensajes recientes</p>
              <p className="text-xs mt-2">Conecta WhatsApp o Telegram para ver los mensajes aquí</p>
            </div>
          ) : (
            messages.map(msg => (
              <div key={`${msg.channel}_${msg.id}`} className="bg-[#0a0d14] border border-slate-800 rounded-xl p-4 flex gap-3">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${
                  msg.channel === 'telegram' ? 'bg-blue-400/10 border border-blue-400/20' : 'bg-emerald-400/10 border border-emerald-400/20'
                }`}>
                  {msg.channel === 'telegram'
                    ? <span className="text-sm">✈️</span>
                    : <User className="w-4 h-4 text-emerald-400" />
                  }
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="text-xs font-bold text-white truncate">{msg.fromName}</span>
                    <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold uppercase ${
                      msg.channel === 'telegram'
                        ? 'bg-blue-400/10 text-blue-400 border border-blue-400/20'
                        : 'bg-emerald-400/10 text-emerald-400 border border-emerald-400/20'
                    }`}>{msg.channel}</span>
                    <span className="text-[9px] text-slate-500 ml-auto flex-shrink-0">
                      {new Date(msg.timestamp).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed break-words">{msg.body}</p>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ── MANUAL CAPTURE ── */}
      {tab === 'manual' && (
        <div className="bg-[#0a0d14] border border-slate-800 rounded-2xl p-6 max-w-md space-y-4">
          <div className="flex items-center gap-2 mb-1">
            <Plus className="w-5 h-5 text-cyan-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-widest">Captura Manual de Venta</h3>
          </div>
          <p className="text-xs text-slate-500">Registra una venta directamente indicando el canal de origen.</p>

          <div className="space-y-3">
            {[
              { label: 'Canal *', el: (
                <select value={manual.canal} onChange={e => setManual(s => ({ ...s, canal: e.target.value }))}
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40">
                  <option value="app">App</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="telegram">Telegram</option>
                </select>
              )},
              { label: 'Nombre del cliente *', el: (
                <input value={manual.nombres} onChange={e => setManual(s => ({ ...s, nombres: e.target.value }))}
                  placeholder="Juan Pérez"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40" />
              )},
              { label: 'Teléfono *', el: (
                <input value={manual.telefono} onChange={e => setManual(s => ({ ...s, telefono: e.target.value }))}
                  placeholder="5551234567"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40" />
              )},
              { label: 'Plan / Servicio', el: (
                <input value={manual.plan} onChange={e => setManual(s => ({ ...s, plan: e.target.value }))}
                  placeholder="Internet 100MB"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40" />
              )},
            ].map(({ label, el }) => (
              <div key={label}>
                <label className="block text-[9px] text-slate-500 uppercase font-bold tracking-widest mb-1.5">{label}</label>
                {el}
              </div>
            ))}

            <button onClick={saveManual}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 font-bold text-xs uppercase tracking-widest hover:bg-cyan-500/20 transition-all">
              <Send className="w-4 h-4" /> Guardar Venta
            </button>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white shadow-xl z-50 animate-in slide-in-from-bottom-4">
          {toast}
        </div>
      )}
    </div>
  );
}
