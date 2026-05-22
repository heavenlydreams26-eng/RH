import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { ArrowLeft, Search, Filter, Download, Upload, Edit, Database, ShieldAlert, Cpu, Columns, Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';

const columnsConfig = [
  { id: 'fecha_solicitud', label: 'FECHA DE CAPTURA' },
  { id: 'asesor_nombre', label: 'ASESOR' },
  { id: 'docs_status', label: 'DOCUMENTOS' },
  { id: 'folio', label: 'FOLIO' },
  { id: 'status', label: 'ESTATUS' },
  { id: 'nombres', label: 'NOMBRE' },
  { id: 'apellido_paterno', label: 'APELLIDO P.' },
  { id: 'apellido_materno', label: 'APELLIDO M.' },
  { id: 'curp', label: 'CURP' },
  { id: 'folio_ine', label: 'FOLIO INE' },
  { id: 'telefono_titular', label: 'TEL. TITULAR' },
  { id: 'telefono_referencia', label: 'TEL. REFERENCIA' },
  { id: 'correo', label: 'CORREO' },
  { id: 'calle', label: 'CALLE' },
  { id: 'numero_exterior', label: 'NUM EXT' },
  { id: 'numero_interior', label: 'NUM INT' },
  { id: 'codigo_postal', label: 'CP' },
  { id: 'colonia', label: 'COLONIA' },
  { id: 'ciudad', label: 'CIUDAD' },
  { id: 'delegacion', label: 'MUNICIPIO' },
  { id: 'entrecalle1', label: 'ENTRECALLE 1' },
  { id: 'entrecalle2', label: 'ENTRECALLE 2' },
  { id: 'coordenadas', label: 'COORDENADAS' },
  { id: 'paquete_nombre', label: 'PAQUETE' },
  { id: 'renta_mensual', label: 'RENTA MENSUAL' },
  { id: 'tipo_cliente', label: 'TIPO CLIENTE' },
  { id: 'tipo_servicio', label: 'TIPO SERVICIO' },
  { id: 'categoria_producto', label: 'CATEGORIA PRODUCTO' },
  { id: 'streaming_elegido', label: 'STREAMING' },
  { id: 'numero_a_portar', label: 'NUM. PORTAR' },
  { id: 'compania_actual', label: 'COMPAÑIA' },
  { id: 'notas', label: 'NOTAS' }
];

export default function MyClientsView({ onBack }: { onBack: () => void }) {
  const [clients, setClients] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  
  // Note editing state
  const [editingClient, setEditingClient] = useState<any | null>(null);
  const [noteText, setNoteText] = useState('');

  const [visibleColumns, setVisibleColumns] = useState<Set<string>>(new Set(columnsConfig.map(c => c.id)));
  const [showColumnMenu, setShowColumnMenu] = useState(false);
  const columnMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (columnMenuRef.current && !columnMenuRef.current.contains(event.target as Node)) {
        setShowColumnMenu(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchSales = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/ventas');
      const data = await res.json();
      setClients(Array.isArray(data) ? data : []);
    } catch (e) {
      toast.error('Error al cargar datos');
      setClients([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchSales(); }, [fetchSales]);

  const toggleColumn = (colId: string) => {
    setVisibleColumns(prev => {
      const next = new Set(prev);
      if (next.has(colId)) {
        if (next.size > 1) next.delete(colId);
      } else {
        next.add(colId);
      }
      return next;
    });
  };

  const getDocsStatus = (client: any) => {
    const ine = client.ine_pdf; // string from db or URLs
    if (ine && ine.length > 10) return 'COMPLETO';
    return 'PENDIENTE';
  };

  const getCellValue = (client: any, colId: string) => {
    if (colId === 'docs_status') return getDocsStatus(client);
    if (colId === 'fecha_solicitud') return client.fecha_solicitud?.split('T')[0] || '';
    if (colId === 'renta_mensual') return client.renta_mensual ? `$${client.renta_mensual}` : '';
    const val = client[colId];
    return val !== null && val !== undefined ? String(val) : '';
  };

  const filteredClients = clients.filter(client => {
    const searchString = `${client.folio} ${client.nombres} ${client.apellido_paterno} ${client.telefono_titular} ${client.asesor_nombre}`.toLowerCase();
    const matchesSearch = searchString.includes(searchTerm.toLowerCase());
    const matchesFilter = filterStatus === 'all' || client.status === filterStatus;
    return matchesSearch && matchesFilter;
  });

  const handleExportCSV = () => {
    const headers = columnsConfig.map(c => c.label);
    const rows = filteredClients.map(c => {
      return columnsConfig.map(col => {
        let val = getCellValue(c, col.id);
        return `"${val.replace(/"/g, '""')}"`;
      });
    });
    
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `neural_crm_ventas_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleImportCSV = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      if (!text) return;
      
      try {
        setLoading(true);
        // Simple CSV parser for demonstration
        const lines = text.split('\n');
        if (lines.length > 1) {
          const headerLine = lines[0].split(',').map(h => h.replace(/^"|"$/g, '').trim());
          const recordsToImport = [];
          
          for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;
            
            const regex = /,(?=(?:(?:[^"]*"){2})*[^"]*$)/;
            const values = line.split(regex).map(v => v.replace(/^"|"$/g, '').replace(/""/g, '"'));
            
            const record: any = {};
            columnsConfig.forEach((col, idx) => {
              const hIndex = headerLine.findIndex(h => h.toUpperCase() === col.label.toUpperCase());
              if (hIndex >= 0 && values[hIndex]) {
                record[col.id] = values[hIndex];
              }
            });
            
            // Map to db column names
            if (record.nombres) {
               recordsToImport.push({
                 folio: record.folio || `FOL-IMP-${Math.floor(Math.random() * 100000)}`,
                 asesor_nombre: record.asesor_nombre || 'Importado',
                 nombres: record.nombres,
                 apellido_paterno: record.apellido_paterno,
                 telefono_titular: record.telefono_titular,
                 paquete_nombre: record.paquete_nombre,
                 status: record.status || 'pendiente',
                 fecha_solicitud: record.fecha_solicitud || new Date().toISOString()
               });
            }
          }
          
          // Import API call for each
          let importedCount = 0;
          for (const rec of recordsToImport) {
             const apiRes = await fetch('/api/ventas', {
               method: 'POST',
               headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify(rec),
             });
             if (apiRes.ok) importedCount++;
          }
          
          toast.success(`Importados ${importedCount} registros exitosamente.`);
          fetchSales();
        }
      } catch (err) {
        toast.error('Error al importar CSV');
        setLoading(false);
      }
    };
    reader.readAsText(file, 'utf-8');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openNoteEditor = (client: any) => {
    setEditingClient(client);
    setNoteText(client.notas || '');
  };

  const saveNote = async () => {
    if (editingClient) {
      try {
        const payload = { ...editingClient, notas: noteText };
        const res = await fetch(`/api/ventas/${editingClient.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) throw new Error('Failed');
        toast.success('Nota actualizada.');
        fetchSales();
      } catch {
        toast.error('Error actualizando nota');
      }
      setEditingClient(null);
    }
  };

  const getStatusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s.includes('procedi') || s.includes('posteada')) return <span className="px-2.5 py-1 bg-cyber-matrix/20 text-cyber-matrix text-[10px] uppercase font-bold tracking-widest rounded-sm border border-cyber-matrix/30">PROCESSED</span>;
    if (s.includes('rechazad') || s.includes('cancel')) return <span className="px-2.5 py-1 bg-red-500/20 text-red-500 text-[10px] uppercase font-bold tracking-widest rounded-sm border border-red-500/30">REJECTED</span>;
    if (s.includes('responde')) return <span className="px-2.5 py-1 bg-amber-500/20 text-amber-400 text-[10px] uppercase font-bold tracking-widest rounded-sm border border-amber-500/30">M.I.A.</span>;
    return <span className="px-2.5 py-1 bg-cyber-neon/20 text-cyber-neon text-[10px] uppercase font-bold tracking-widest rounded-sm border border-cyber-neon/30">PENDING</span>;
  };

  const visibleColumnsList = columnsConfig.filter(c => visibleColumns.has(c.id));

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex items-center gap-4">
        <button 
          onClick={onBack}
          className="p-2 hover:bg-cyber-neon/10 rounded-xl transition-colors border border-transparent hover:border-cyber-neon/30 text-cyber-electric/70 hover:text-cyber-neon"
        >
          <ArrowLeft className="w-6 h-6" />
        </button>
        <div>
          <h2 className="text-3xl font-bold text-white uppercase tracking-tight flex items-center gap-3">
            <Database className="w-8 h-8 text-cyber-electric" />
            Neural CRM Core
          </h2>
          <p className="text-cyber-electric/70 text-sm font-medium uppercase tracking-widest pl-11">Dynamic Lead Management & Validation Pipeline</p>
        </div>
      </div>

      <div className="glass-panel rounded-2xl border-cyber-electric/30 p-6 flex flex-col h-[75vh] shadow-[0_0_30px_rgba(0,0,0,0.5)] relative overflow-hidden">
        {/* Subtle background tech grid */}
        <div className="absolute inset-0 bg-[linear-gradient(rgba(3,154,220,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(3,154,220,0.03)_1px,transparent_1px)] bg-[size:40px_40px] pointer-events-none" />
        
        <div className="absolute top-0 left-0 w-full h-[2px] bg-gradient-to-r from-cyber-matrix via-cyber-neon to-cyber-electric z-10" />

        {/* Toolbar */}
        <div className="flex flex-col md:flex-row justify-between items-center gap-4 mb-6 relative z-10">
          <div className="flex items-center gap-4 w-full md:w-auto">
            <div className="relative flex-1 md:w-64 group">
              <Search className="w-4 h-4 text-cyber-electric/50 group-hover:text-cyber-neon absolute left-3 top-1/2 -translate-y-1/2 transition-colors" />
              <input 
                type="text" 
                placeholder="INPUT QUERY..." 
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full bg-cyber-black/60 border border-cyber-electric/20 rounded-xl py-2 pl-10 pr-4 text-sm font-mono text-white placeholder:text-cyber-electric/30 focus:outline-none focus:border-cyber-neon focus:ring-1 focus:ring-cyber-neon/50 transition-all uppercase"
              />
            </div>
            <div className="relative group">
              <Filter className="w-4 h-4 text-cyber-electric/50 group-hover:text-cyber-neon absolute left-3 top-1/2 -translate-y-1/2 transition-colors" />
              <select 
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value)}
                className="bg-cyber-black/60 border border-cyber-electric/20 rounded-xl py-2 pl-10 pr-8 text-xs font-bold tracking-widest text-cyber-electric uppercase focus:outline-none focus:border-cyber-neon focus:ring-1 focus:ring-cyber-neon/50 transition-all appearance-none"
              >
                <option value="all" className="bg-cyber-dark text-white">ALL NODES</option>
                <option value="Procedió" className="bg-cyber-dark text-white">PROCESSED</option>
                <option value="No responde" className="bg-cyber-dark text-white">M.I.A.</option>
                <option value="Pendiente" className="bg-cyber-dark text-white">PENDING</option>
                <option value="Rechazado" className="bg-cyber-dark text-white">REJECTED</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-3 w-full md:w-auto">
            {/* Column toggler */}
            <div className="relative" ref={columnMenuRef}>
              <button
                onClick={() => setShowColumnMenu(!showColumnMenu)}
                className="flex items-center gap-2 px-4 py-2 border border-cyber-electric/30 hover:border-cyber-electric bg-cyber-black/50 hover:bg-cyber-electric/10 text-cyber-electric rounded-lg text-xs font-bold uppercase tracking-widest transition-all"
              >
                <Columns className="w-4 h-4" /> Columnas
              </button>
              {showColumnMenu && (
                <div className="absolute right-0 top-full mt-2 w-64 max-h-96 overflow-y-auto bg-slate-900 border border-white/10 rounded-xl shadow-2xl z-50 p-2 text-sm custom-scrollbar">
                  <div className="flex justify-between items-center px-2 py-1 mb-2 border-b border-white/5 pb-2">
                    <span className="font-bold text-white uppercase text-xs tracking-wider">Columnas</span>
                    <button onClick={() => setShowColumnMenu(false)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
                  </div>
                  {columnsConfig.map(col => (
                    <label key={col.id} className="flex items-center gap-3 px-2 py-1.5 hover:bg-white/5 rounded cursor-pointer">
                      <div className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${visibleColumns.has(col.id) ? 'bg-cyber-neon border-cyber-neon text-black' : 'border-slate-600'}`}>
                        {visibleColumns.has(col.id) && <Check className="w-3 h-3" />}
                      </div>
                      <span className="text-slate-300 font-medium text-xs">{col.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <input 
              type="file" 
              accept=".csv" 
              className="hidden" 
              ref={fileInputRef}
              onChange={handleImportCSV}
            />
            <button 
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-2 px-4 py-2 border border-cyber-electric/30 hover:border-cyber-electric bg-cyber-black/50 hover:bg-cyber-electric/10 text-cyber-electric rounded-lg text-xs font-bold uppercase tracking-widest transition-all"
            >
              <Upload className="w-4 h-4" /> Import CSV
            </button>
            <button 
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-4 py-2 border border-cyber-neon/50 hover:border-cyber-neon bg-cyber-neon/10 hover:bg-cyber-neon/20 text-cyber-neon rounded-lg text-xs font-bold uppercase tracking-widest transition-all shadow-[0_0_15px_rgba(0,229,255,0.1)] hover:shadow-[0_0_20px_rgba(0,229,255,0.3)]"
            >
              <Download className="w-4 h-4" /> Export DB
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto border border-cyber-electric/20 rounded-xl relative z-10 custom-scrollbar pb-12">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="w-8 h-8 text-cyber-electric animate-spin" />
            </div>
          ) : (
            <table className="w-max min-w-full text-left text-sm text-cyber-electric/90">
              <thead className="text-[10px] font-bold tracking-widest text-cyber-neon uppercase bg-cyber-black/95 sticky top-0 z-20 backdrop-blur-md">
                <tr>
                  <th className="px-4 py-4 font-bold border-b border-cyber-electric/20 sticky left-0 bg-cyber-black/95 z-30 min-w-[80px]">OPC</th>
                  {visibleColumnsList.map(col => (
                    <th key={col.id} className="px-4 py-4 font-bold border-b border-cyber-electric/20 whitespace-nowrap">{col.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-cyber-electric/10 bg-cyber-dark/40">
                {filteredClients.map((client) => (
                  <tr key={client.id} className="hover:bg-cyber-neon/5 transition-colors group">
                    <td className="px-4 py-3 sticky left-0 bg-cyber-dark/95 z-10 group-hover:bg-slate-900 border-r border-cyber-electric/10">
                      <div className="flex justify-center items-center gap-2">
                        <button 
                          onClick={() => openNoteEditor(client)}
                          className="p-1.5 text-cyber-electric/60 hover:text-cyber-neon hover:bg-cyber-neon/10 rounded-lg transition-colors border border-transparent hover:border-cyber-neon/30"
                          title="Override Log"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                    {visibleColumnsList.map(col => (
                      <td key={col.id} className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-300">
                        {col.id === 'status' ? getStatusBadge(client.status) : 
                         col.id === 'docs_status' ? (
                           getDocsStatus(client) === 'COMPLETO' ? 
                             <span className="text-emerald-400 font-bold">COMPLETO</span> : 
                             <span className="text-amber-400">PENDIENTE</span>
                         ) : getCellValue(client, col.id)}
                      </td>
                    ))}
                  </tr>
                ))}
                {filteredClients.length === 0 && (
                  <tr>
                    <td colSpan={visibleColumnsList.length + 1} className="px-4 py-12 text-center text-cyber-electric/50">
                      <div className="flex flex-col items-center justify-center gap-3">
                        <ShieldAlert className="w-10 h-10 text-cyber-electric/30" />
                        <p className="uppercase tracking-widest font-bold text-xs">No records matched active search criteria.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Note Editor Modal */}
      {editingClient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-cyber-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="glass-panel-neon border-cyber-neon/50 rounded-2xl p-8 w-full max-w-lg shadow-[0_0_50px_rgba(0,229,255,0.15)] relative overflow-hidden">
            <div className="absolute top-0 left-0 w-full h-1 bg-cyber-neon"></div>
            
            <div className="flex items-center gap-3 mb-2">
               <Cpu className="w-6 h-6 text-cyber-neon" />
               <h3 className="text-xl font-bold text-white uppercase tracking-wider">Log Override: <span className="text-cyber-neon">{editingClient.nombres}</span></h3>
            </div>
            
            <div className="flex items-center gap-2 mb-6">
               <span className="text-xs text-cyber-electric/70 uppercase tracking-widest font-bold">Current State:</span>
               {getStatusBadge(editingClient.status)}
            </div>
            
            <textarea
              value={noteText}
              onChange={e => setNoteText(e.target.value)}
              placeholder="ENTER SYSTEM NOTES OR RECOVERY PROCEDURES..."
              className="w-full h-32 bg-cyber-black/70 border border-cyber-electric/30 rounded-xl p-4 text-sm font-mono text-cyber-neon placeholder:text-cyber-electric/30 focus:outline-none focus:border-cyber-neon focus:ring-1 focus:ring-cyber-neon/50 transition-all resize-none mb-6"
            />
            
            <div className="flex justify-end gap-3 font-mono">
              <button 
                onClick={() => setEditingClient(null)}
                className="px-5 py-2 hover:bg-white/5 border border-transparent hover:border-slate-500/30 text-slate-300 rounded-lg text-xs uppercase tracking-widest font-bold transition-all"
              >
                Abort
              </button>
              <button 
                onClick={saveNote}
                className="px-5 py-2 bg-cyber-electric hover:bg-cyber-neon text-cyber-black rounded-lg text-xs uppercase tracking-widest font-bold transition-all shadow-[0_0_15px_rgba(3,154,220,0.4)] hover:shadow-[0_0_20px_rgba(0,229,255,0.6)]"
              >
                Commit Write
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
