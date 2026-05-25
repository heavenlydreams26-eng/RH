import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');

// Asegura que exista el directorio general de uploads
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export interface ProcessedFilesResult {
  ine_pdf: string | null;
  comprobante_pdf: string | null;
  contrato_pdf: string | null;
  cleanedMetadata: string;
  [key: string]: string | null;
}

/**
 * Guarda un archivo base64 físicamente en disco.
 * Si es una imagen y sharp está disponible, la comprime a JPG progresivo con calidad 80.
 * Devuelve la URL pública relativa (ej: /uploads/ventas/FOLIO/archivo.jpg).
 */
async function saveBase64File(
  base64Str: string,
  folderPath: string,
  fileNameWithoutExt: string
): Promise<string | null> {
  if (!base64Str || typeof base64Str !== 'string') return null;

  try {
    const match = base64Str.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.*)$/);
    
    let mimeType = '';
    let rawData = '';

    if (!match) {
      // Caso especial: PDF puro en base64 (ej: output de jsPDF o base64 directo)
      if (base64Str.startsWith('data:application/pdf') || base64Str.includes('JVBERi')) {
        const pureBase64 = base64Str.includes('base64,') ? base64Str.split('base64,')[1] : base64Str;
        const buffer = Buffer.from(pureBase64, 'base64');
        const outputPath = path.join(folderPath, `${fileNameWithoutExt}.pdf`);
        fs.writeFileSync(outputPath, buffer);
        return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.pdf`;
      }
      return null;
    } else {
      mimeType = match[1];
      rawData = match[2];
    }

    const buffer = Buffer.from(rawData, 'base64');

    if (!fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true });
    }

    // Si es PDF, audio o video, guardarlo de forma directa
    if (mimeType.includes('pdf')) {
      const outputPath = path.join(folderPath, `${fileNameWithoutExt}.pdf`);
      fs.writeFileSync(outputPath, buffer);
      return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.pdf`;
    }

    if (mimeType.startsWith('audio/')) {
      const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'audio';
      const outputPath = path.join(folderPath, `${fileNameWithoutExt}.${ext}`);
      fs.writeFileSync(outputPath, buffer);
      return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.${ext}`;
    }

    if (mimeType.startsWith('video/')) {
      const ext = mimeType.includes('webm') ? 'webm' : mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'mp4';
      const outputPath = path.join(folderPath, `${fileNameWithoutExt}.${ext}`);
      fs.writeFileSync(outputPath, buffer);
      return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.${ext}`;
    }

    if (!mimeType.startsWith('image/')) {
      const ext = mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
      const outputPath = path.join(folderPath, `${fileNameWithoutExt}.${ext}`);
      fs.writeFileSync(outputPath, buffer);
      return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.${ext}`;
    }

    // Si es imagen, comprimir a progressive JPG para web móvil rápida
    const outputPath = path.join(folderPath, `${fileNameWithoutExt}.jpg`);
    await sharp(buffer)
      .jpeg({ quality: 80, progressive: true })
      .toFile(outputPath);

    return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.jpg`;
  } catch (error) {
    console.error(`[storage-utils] Error al guardar el archivo ${fileNameWithoutExt}:`, error);
    return null;
  }
}

/**
 * Extrae los pesados strings base64 del cuerpo de la venta, los guarda físicamente
 * en disco y elimina las propiedades base64 del JSON de metadatos antes de guardarlo en SQLite.
 */
export async function processVentaFiles(
  folio: string,
  body: any
): Promise<ProcessedFilesResult> {
  const safeFolio = (folio || 'SF_' + Date.now()).replace(/[^a-zA-Z0-9-_]/g, '');
  const clientName = [
    body.nombres,
    body.apellido_paterno,
    body.apellido_materno,
    body.apellidos,
  ].filter(Boolean).join(' ').trim();
  const safeClient = (clientName || 'Cliente_sin_nombre')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9-_ ]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  const folderPath = path.join(UPLOADS_DIR, 'ventas', `${safeClient}_${safeFolio}`);

  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }

  let formMetadata: any = {};
  try {
    formMetadata = typeof body.metadata === 'string' ? JSON.parse(body.metadata) : { ...body.metadata };
  } catch (e) {
    formMetadata = {};
  }

  const fileMappings = [
    ['ine_frente_pdf', 'ine-frente', body.ine_frente_pdf || formMetadata.ineFrente],
    ['ine_reverso_pdf', 'ine-reverso', body.ine_reverso_pdf || formMetadata.ineReverso],
    ['curp_pdf', 'curp', body.curp_pdf || formMetadata.curpDoc],
    ['comprobante_pdf', 'comprobante-domicilio', body.comprobante_pdf || formMetadata.comprobanteDomicilio],
    ['autorizacion_pdf', 'autorizacion', body.autorizacion_pdf || formMetadata.autorizacion],
    ['contrato_pdf', 'formato-app-firmado', body.contrato_pdf || formMetadata.contratoPdf],
    ['captura_siac_pdf', 'captura-folio-siac', body.captura_siac_pdf || formMetadata.capturaSiac],
    ['anexo_portabilidad_frente_pdf', 'anexo-portabilidad-frente', body.anexo_portabilidad_frente_pdf || formMetadata.anexoPortabilidadFrente],
    ['anexo_portabilidad_atras_pdf', 'anexo-portabilidad-atras', body.anexo_portabilidad_atras_pdf || formMetadata.anexoPortabilidadAtras],
    ['audio_llamada', 'audio-llamada', body.audio_llamada || formMetadata.audioLlamada],
    ['video_firma', 'video-firma', body.video_firma || formMetadata.videoFirma],
  ] as const;

  const processed: Record<string, string | null> = {};
  for (const [field, fileName, source] of fileMappings) {
    processed[field] = source ? await saveBase64File(source, folderPath, fileName) : null;
  }

  // ELIMINAR los pesados base64 para que no hinchen la DB SQLite
  delete formMetadata.ineFrente;
  delete formMetadata.ineReverso;
  delete formMetadata.curpDoc;
  delete formMetadata.comprobanteDomicilio;
  delete formMetadata.autorizacion;
  delete formMetadata.contratoPdf;
  delete formMetadata.capturaSiac;
  delete formMetadata.anexoPortabilidadFrente;
  delete formMetadata.anexoPortabilidadAtras;
  delete formMetadata.audioLlamada;
  delete formMetadata.videoFirma;

  // Agregar las rutas URLs en los metadatos para futura compatibilidad frontend
  if (processed.ine_frente_pdf) formMetadata.ineFrenteUrl = processed.ine_frente_pdf;
  if (processed.ine_reverso_pdf) formMetadata.ineReversoUrl = processed.ine_reverso_pdf;
  if (processed.curp_pdf) formMetadata.curpUrl = processed.curp_pdf;
  if (processed.comprobante_pdf) formMetadata.comprobanteUrl = processed.comprobante_pdf;
  if (processed.autorizacion_pdf) formMetadata.autorizacionUrl = processed.autorizacion_pdf;
  if (processed.contrato_pdf) formMetadata.contratoUrl = processed.contrato_pdf;
  if (processed.captura_siac_pdf) formMetadata.capturaSiacUrl = processed.captura_siac_pdf;
  if (processed.anexo_portabilidad_frente_pdf) formMetadata.anexoPortabilidadFrenteUrl = processed.anexo_portabilidad_frente_pdf;
  if (processed.anexo_portabilidad_atras_pdf) formMetadata.anexoPortabilidadAtrasUrl = processed.anexo_portabilidad_atras_pdf;
  if (processed.audio_llamada) formMetadata.audioLlamadaUrl = processed.audio_llamada;
  if (processed.video_firma) formMetadata.videoFirmaUrl = processed.video_firma;

  const ineUrls = [processed.ine_frente_pdf, processed.ine_reverso_pdf].filter(Boolean).join(',');

  return {
    ...processed,
    ine_pdf: ineUrls || null,
    comprobante_pdf: processed.comprobante_pdf || null,
    contrato_pdf: processed.contrato_pdf || null,
    cleanedMetadata: JSON.stringify(formMetadata)
  };
}
