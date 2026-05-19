/**
 * CurpConsultaModal — Modal para consultar/generar CURP con algoritmo oficial RENAPO.
 *
 * Inspirado en la app "TramitesMX": el usuario llena sus datos personales
 * y se genera la CURP. Después se le ofrece abrir el sitio oficial de gob.mx
 * para descargar el PDF firmado por SEGOB.
 */
import React, { useState, useEffect } from 'react';
import { X, FileText, Loader2, ExternalLink, Copy, CheckCircle, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';

interface CurpFields {
  nombres: string;
  primerApellido: string;
  segundoApellido: string;
  fechaNacimiento: string; // YYYY-MM-DD
  sexo: 'H' | 'M';
  entidadNacimiento: string;
}

interface CurpResult {
  curp: string;
  urlConsultaOficial: string;
  warnings: string[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  // Si se proporciona, autorelena los datos iniciales (desde el formulario padre)
  initial?: Partial<CurpFields>;
  // Callback cuando se confirma una CURP — el padre la recibe para autollenar su form
  onConfirm: (data: { curp: string; nombres: string; primerApellido: string; segundoApellido: string }) => void;
}

export function CurpConsultaModal({ open, onClose, initial, onConfirm }: Props) {
  const [fields, setFields] = useState<CurpFields>({
    nombres: initial?.nombres || '',
    primerApellido: initial?.primerApellido || '',
    segundoApellido: initial?.segundoApellido || '',
    fechaNacimiento: initial?.fechaNacimiento || '',
    sexo: (initial?.sexo as 'H' | 'M') || 'H',
    entidadNacimiento: initial?.entidadNacimiento || '',
  });
  const [entidades, setEntidades] = useState<{ nombre: string; clave: string }[]>([]);
  const [result, setResult] = useState<CurpResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Cargar lista de entidades al abrir
  useEffect(() => {
    if (!open) return;
    fetch('/api/curp/entidades').then(r => r.json()).then(setEntidades).catch(() => {});
  }, [open]);

  // Reset al cerrar
  useEffect(() => {
    if (!open) {
      setResult(null);
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await fetch('/api/curp/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Error al generar CURP');
      setResult({
        curp: data.curp,
        urlConsultaOficial: data.urlConsultaOficial,
        warnings: data.warnings || [],
      });
      toast.success(`CURP generada: ${data.curp}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const copyToClipboard = () => {
    if (!result) return;
    navigator.clipboard.writeText(result.curp);
    toast.success('CURP copiada al portapapeles');
  };

  const confirmAndClose = () => {
    if (!result) return;
    onConfirm({
      curp: result.curp,
      nombres: fields.nombres,
      primerApellido: fields.primerApellido,
      segundoApellido: fields.segundoApellido,
    });
    toast.success('CURP aplicada al formulario');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-blue-500/30 rounded-2xl shadow-2xl shadow-blue-500/20 w-full max-w-2xl my-8">
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/20 flex items-center justify-center">
              <FileText className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Consultar CURP</h2>
              <p className="text-xs text-slate-400">Algoritmo oficial RENAPO + descarga PDF de SEGOB</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white p-1 rounded hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5">
          {!result ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Nombre(s) <span className="text-red-400">*</span></label>
                  <input
                    type="text"
                    required
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    placeholder="ANTONIO"
                    value={fields.nombres}
                    onChange={e => setFields({ ...fields, nombres: e.target.value.toUpperCase() })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Primer Apellido <span className="text-red-400">*</span></label>
                  <input
                    type="text"
                    required
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    placeholder="PEREZ"
                    value={fields.primerApellido}
                    onChange={e => setFields({ ...fields, primerApellido: e.target.value.toUpperCase() })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Segundo Apellido</label>
                  <input
                    type="text"
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    placeholder="FLORES"
                    value={fields.segundoApellido}
                    onChange={e => setFields({ ...fields, segundoApellido: e.target.value.toUpperCase() })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Fecha de Nacimiento <span className="text-red-400">*</span></label>
                  <input
                    type="date"
                    required
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    value={fields.fechaNacimiento}
                    onChange={e => setFields({ ...fields, fechaNacimiento: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Sexo <span className="text-red-400">*</span></label>
                  <select
                    required
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    value={fields.sexo}
                    onChange={e => setFields({ ...fields, sexo: e.target.value as 'H' | 'M' })}
                  >
                    <option value="H">H — Hombre</option>
                    <option value="M">M — Mujer</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Entidad de Nacimiento <span className="text-red-400">*</span></label>
                  <select
                    required
                    className="w-full bg-slate-950/80 border border-white/10 rounded-lg p-2.5 text-white text-sm focus:ring-1 focus:ring-blue-500"
                    value={fields.entidadNacimiento}
                    onChange={e => setFields({ ...fields, entidadNacimiento: e.target.value })}
                  >
                    <option value="">— Selecciona —</option>
                    {entidades.map(e => (
                      <option key={e.clave} value={e.nombre}>{e.nombre} ({e.clave})</option>
                    ))}
                  </select>
                </div>
              </div>

              {error && (
                <div className="bg-red-500/10 border border-red-500/30 text-red-300 text-xs p-3 rounded-lg flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 disabled:opacity-50 text-white py-3 rounded-xl font-bold flex items-center justify-center gap-2"
              >
                {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
                {loading ? 'Generando...' : 'Generar CURP'}
              </button>

              <p className="text-[10px] text-slate-500 text-center">
                La CURP se genera con el algoritmo oficial RENAPO. Para obtener el PDF firmado por SEGOB,
                se abrirá automáticamente el sitio oficial de gob.mx después de generarla.
              </p>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Resultado */}
              <div className="bg-gradient-to-r from-green-500/10 to-emerald-500/10 border border-green-500/30 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <CheckCircle className="w-5 h-5 text-green-400" />
                  <span className="text-sm font-bold text-green-300">CURP Generada</span>
                </div>
                <div className="flex items-center gap-2 bg-slate-950 border border-green-500/30 rounded-lg p-3">
                  <code className="flex-1 font-mono text-lg text-green-300 tracking-widest">{result.curp}</code>
                  <button
                    type="button"
                    onClick={copyToClipboard}
                    className="text-xs text-slate-400 hover:text-white p-1.5 rounded hover:bg-white/10"
                    title="Copiar"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Warnings */}
              {result.warnings.length > 0 && (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 space-y-1">
                  {result.warnings.map((w, i) => (
                    <div key={i} className="text-[11px] text-amber-300 flex items-start gap-1.5">
                      <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Acciones */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <a
                  href={result.urlConsultaOficial}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-emerald-600 hover:bg-emerald-500 text-white py-2.5 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  Descargar PDF Oficial
                </a>
                <button
                  type="button"
                  onClick={confirmAndClose}
                  className="bg-blue-600 hover:bg-blue-500 text-white py-2.5 px-4 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <CheckCircle className="w-4 h-4" />
                  Aplicar al Formulario
                </button>
              </div>

              <button
                type="button"
                onClick={() => setResult(null)}
                className="w-full text-xs text-slate-400 hover:text-white py-2"
              >
                ← Editar datos y regenerar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
