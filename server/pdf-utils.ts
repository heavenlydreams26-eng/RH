/**
 * Convierte un PDF (ya sea string base64 o Buffer) en un array de Buffers de imágenes PNG.
 * Devuelve por defecto solo la primera página para optimizar el rendimiento de la IA / OCR.
 * Usa importación dinámica para evitar crasheos si la dependencia nativa 'canvas' no se pudo instalar.
 */
export async function convertPdfToImages(pdfBase64OrBuffer: string | Buffer): Promise<Buffer[]> {
  try {
    let pdf2img: any;
    try {
      // @ts-ignore
      pdf2img = await import('pdf-img-convert');
    } catch (e) {
      throw new Error(
        'La librería "pdf-img-convert" (o la compilación nativa de "canvas") no está disponible en este sistema Windows. ' +
        'Por favor, sube el documento en formato imagen (PNG/JPG) o configura tu GEMINI_API_KEY para procesar PDFs de forma nativa.'
      );
    }

    let pdfData: Uint8Array | string;
    if (typeof pdfBase64OrBuffer === 'string') {
      const stripped = pdfBase64OrBuffer.replace(/^data:application\/pdf;base64,/, '');
      pdfData = Buffer.from(stripped, 'base64');
    } else {
      pdfData = pdfBase64OrBuffer;
    }

    // Convertimos la primera página
    const outputImages = await pdf2img.convert(pdfData, {
      page_numbers: [1]
    });

    return outputImages.map((img: any) => Buffer.from(img));
  } catch (error) {
    console.error('[pdf-utils] Error al convertir PDF a imagen:', error);
    throw error;
  }
}
