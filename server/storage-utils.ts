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

    // Si es PDF, guardarlo de forma directa
    if (mimeType.includes('pdf')) {
      const outputPath = path.join(folderPath, `${fileNameWithoutExt}.pdf`);
      fs.writeFileSync(outputPath, buffer);
      return `/uploads/ventas/${path.basename(folderPath)}/${fileNameWithoutExt}.pdf`;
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
  const folderPath = path.join(UPLOADS_DIR, 'ventas', safeFolio);

  if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath, { recursive: true });
  }

  let formMetadata: any = {};
  try {
    formMetadata = typeof body.metadata === 'string' ? JSON.parse(body.metadata) : { ...body.metadata };
  } catch (e) {
    formMetadata = {};
  }

  // 1. Guardar PDF del Contrato firmado
  const contratoUrl = await saveBase64File(body.contrato_pdf || formMetadata.contratoPdf, folderPath, 'contrato');

  // 2. Guardar INE Frente
  const ineFrenteUrl = await saveBase64File(formMetadata.ineFrente, folderPath, 'ine-frente');
  
  // 3. Guardar INE Reverso
  const ineReversoUrl = await saveBase64File(formMetadata.ineReverso, folderPath, 'ine-reverso');

  // 4. Guardar CURP
  const curpUrl = await saveBase64File(formMetadata.curpDoc, folderPath, 'curp');

  // 5. Guardar Comprobante
  const comprobanteUrl = await saveBase64File(formMetadata.comprobanteDomicilio, folderPath, 'comprobante');

  // ELIMINAR los pesados base64 para que no hinchen la DB SQLite
  delete formMetadata.ineFrente;
  delete formMetadata.ineReverso;
  delete formMetadata.curpDoc;
  delete formMetadata.comprobanteDomicilio;
  delete formMetadata.contratoPdf;

  // Agregar las rutas URLs en los metadatos para futura compatibilidad frontend
  if (ineFrenteUrl) formMetadata.ineFrenteUrl = ineFrenteUrl;
  if (ineReversoUrl) formMetadata.ineReversoUrl = ineReversoUrl;
  if (curpUrl) formMetadata.curpUrl = curpUrl;
  if (comprobanteUrl) formMetadata.comprobanteUrl = comprobanteUrl;
  if (contratoUrl) formMetadata.contratoUrl = contratoUrl;

  const ineUrls = [ineFrenteUrl, ineReversoUrl].filter(Boolean).join(',');

  return {
    ine_pdf: ineUrls || null,
    comprobante_pdf: comprobanteUrl || null,
    contrato_pdf: contratoUrl || null,
    cleanedMetadata: JSON.stringify(formMetadata)
  };
}
