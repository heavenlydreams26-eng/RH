/**
 * OCR multi-proveedor con fallback en cascada:
 *   1. Gemini 1.5 Pro (Google) — potente, ~3-5s, requiere GEMINI_API_KEY
 *   2. GPT-4o-mini (OpenAI)    — rápido, ~3-5s, requiere OPENAI_API_KEY
 *   3. Ollama (local/remoto)   — flexible, ~5-10s, requiere OLLAMA_URL
 *   4. Tesseract.js            — fallback offline, ~5-10s, sin red ni API key
 *
 * Si los cuatro fallan, lanza error.
 *
 * Variables de entorno:
 *   GEMINI_API_KEY     — clave para Gemini 1.5 Pro
 *   OPENAI_API_KEY     — clave para GPT-4o-mini
 *   OLLAMA_URL         — URL del servidor Ollama (ej: http://localhost:11434)
 *   OLLAMA_API_KEY     — opcional, clave de autenticación para Ollama
 *   OCR_PRIMARY        — opcional, fuerza proveedor primario: 'gemini' | 'openai' | 'ollama' | 'tesseract'
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { runTesseractIne, runTesseractComprobante, runTesseractSiac } from './ocr-tesseract';

const GEMINI_API_KEY   = process.env.GEMINI_API_KEY || '';
const OPENAI_API_KEY    = process.env.OPENAI_API_KEY || '';
const OLLAMA_URL        = process.env.OLLAMA_URL || '';
const OLLAMA_API_KEY    = process.env.OLLAMA_API_KEY || '';
const OCR_PRIMARY       = (process.env.OCR_PRIMARY || 'gemini').toLowerCase();

const GEMINI_MODEL    = 'gemini-2.5-flash';
const OPENAI_MODEL    = 'gpt-4o-mini';
const OLLAMA_MODEL    = 'glm-ocr';

const TIMEOUT_MS_LLM       = 45_000;  // 45s para GPT/Claude
const TIMEOUT_MS_TESSERACT = 60_000;  // 60s para tesseract local

export type OcrProvider = 'gemini' | 'openai' | 'ollama' | 'tesseract';
export type OcrDocType  = 'ine' | 'comprobante' | 'siac';

export interface OcrResult {
  text: string;
  fields: Record<string, string>;
  provider: OcrProvider;
  model: string;
  durationMs: number;
  fallbackReason?: string; // por qué se cayó al siguiente proveedor
}

// ─── PROMPTS (compartidos entre GPT y Claude) ────────────────────────────────

const INE_PROMPT = `You are a precise OCR system for Mexican INE/IFE identity cards OR a CURP document (Constancia de Clave Única de Registro de Población).

═══════════════════════════════════════════════════════════════
DOCUMENT TYPE DETECTION (look at the image first):
═══════════════════════════════════════════════════════════════

📄 CURP DOCUMENT (Constancia de Clave Única de Registro de Población):
   - Title: "ESTADOS UNIDOS MEXICANOS / CONSTANCIA DE LA CLAVE ÚNICA DE REGISTRO DE POBLACIÓN"
   - Issued by SEGOB (Secretaría de Gobernación / RENAPO)
   - White paper with eagle/coat of arms watermark
   - Green/golden border
   - "Soy México" stamp on left side

   EXACT STRUCTURE OF CURP DOCUMENT:
   ┌─────────────────────────────────────────────┐
   │  Clave:                                     │
   │  XXXX######HMXXXXXX##   ← This is the CURP  │
   │                                             │
   │  Nombre                                     │
   │  NOMBRE_S APELLIDO_PATERNO APELLIDO_MATERNO │
   │  ↑──────↑ ↑──────────────↑ ↑──────────────↑ │
   │  (1st)    (2nd word)       (3rd+ words)     │
   │                                             │
   │  Entidad de registro:                       │
   │  CHIAPAS / CDMX / etc.                      │
   └─────────────────────────────────────────────┘

   BARCODE/FOLIO: At the bottom, there's a 1D barcode followed by a 15-digit
   number (e.g. "107107199700809") — this is the folio of the document.

   NAME PARSING RULES (for CURP doc):
   - The "Nombre" line typically has 3 parts separated by spaces:
     [FIRST_NAME(S)] [APELLIDO_PATERNO] [APELLIDO_MATERNO]
   - Example: "ANTONIO PEREZ FLORES" → nombres="ANTONIO", apellidoPaterno="PEREZ", apellidoMaterno="FLORES"
   - Example: "MARIA GUADALUPE LOPEZ MARTINEZ" → nombres="MARIA GUADALUPE", apellidoPaterno="LOPEZ", apellidoMaterno="MARTINEZ"
   - VALIDATE using the CURP: first 4 chars of CURP = first letter of APELLIDO_PATERNO + first VOCAL of APELLIDO_PATERNO + first letter of APELLIDO_MATERNO + first letter of NOMBRE
     Example: "PEFA" → P(EREZ) + E(vocal) + F(LORES) + A(NTONIO) ✓
   - All address fields stay EMPTY (CURP doc has no address)

📇 INE/IFE CARD:

CRITICAL — read text EXACTLY as printed. Do not invent, guess, or auto-correct names.

STRUCTURE of an INE card (front side):
- Top: "INSTITUTO NACIONAL ELECTORAL — CREDENCIAL PARA VOTAR"
- "NOMBRE" label, then 3 lines in this exact order:
    line 1 = APELLIDO PATERNO (first surname, all uppercase)
    line 2 = APELLIDO MATERNO (second surname, all uppercase)
    line 3 = NOMBRE(S) (given names, all uppercase)
- "DOMICILIO" label, then 3-4 lines:
    line 1 = street + number (e.g. "C ELOY CAVAZOS MZA 12 LT 9")
    line 2 = colonia/neighborhood with CP (e.g. "57710 COL SAN MIGUEL TEOTONGO")
    line 3 = municipio + state (e.g. "IZTAPALAPA, CDMX")
- "CLAVE DE ELECTOR" — 18 alphanumeric chars (mix of letters + numbers)
- "CURP" — 18 chars: 4 LETTERS + 6 DIGITS + 1 LETTER (H or M for sex) + 5 LETTERS + 1 alphanumeric + 1 DIGIT
- "FECHA DE NACIMIENTO" — DD/MM/YYYY
- "SEXO" — H or M

VALIDATION rules — apply BEFORE outputting:
1. CURP MUST match pattern: [A-Z]{4}[0-9]{6}[HM][A-Z]{5}[A-Z0-9][0-9]
2. CLAVE DE ELECTOR is DIFFERENT from CURP (do not confuse them)
3. Surnames and names are in UPPERCASE Spanish letters only (A-Z, Ñ, accents)
4. If a field is unreadable, leave it as "" — DO NOT fabricate
5. CRITICAL: For CURP DOCUMENT (not INE card), always extract nombres + apellidos
   by SPLITTING the "Nombre" line. NEVER return empty names if the CURP doc
   has clearly readable text in the "Nombre" field.
6. folioIne field can hold either: INE folio (10 digits, right side of INE),
   OR CURP doc folio (15 digits, below the barcode at bottom)

ADDRESS NOTES (for INE only — CURP docs don't have address):
- Mexican addresses can use either "INT/EXT" or "MZ/LT" format
- If address uses MZ/LT (manzana/lote), put numbers in those fields instead of numeroExterior
- Include the FULL street prefix: AV, CALLE, BLVD, CDA, CALZ, PROL, CARR, AND, PASEO, PRIV, etc.

Respond ONLY with this exact JSON (no markdown, no commentary):

{
  "nombres": "",
  "apellidoPaterno": "",
  "apellidoMaterno": "",
  "curp": "",
  "folioIne": "",
  "calle": "street WITH prefix (AV/CALLE/BLVD/etc.)",
  "numeroExterior": "or 'S/N' if none, empty if uses MZ/LT",
  "numeroInterior": "",
  "manzana": "MZ number if format uses manzana/lote",
  "lote": "LT number if format uses manzana/lote",
  "edificio": "",
  "departamento": "",
  "piso": "",
  "colonia": "",
  "codigoPostal": "",
  "delegacion": "alcaldía / municipio",
  "ciudad": "city or state code",
  "rawText": "every line of text you can read, separated by \\n"
}`;

const COMPROBANTE_PROMPT = `You are an expert OCR system for Mexican utility bills / proof of address documents (CFE, Izzi, Totalplay, Telmex, Telcel Hogar, Megacable, Total Play, agua, gas, predial, etc.).

CRITICAL: Mexican addresses use MANY different formats. You MUST detect ALL components correctly.

═══ STREET PREFIXES (TIPO DE VIALIDAD) — extract separately if present ═══
Common prefixes: AV / AVE / AVENIDA, BLVD / BOULEVARD / BULEVAR, CALLE / C., CDA / CERRADA,
CALLEJON / CJON, CALZADA / CALZ, CARRETERA / CARR, CIRCUITO / CIRC, CONTINUACION / CONT,
DIAGONAL / DIAG, PROLONGACION / PROL, ANDADOR / AND, PLAZA / PZA, PASEO / PSO,
PRIVADA / PRIV, RETORNO / RET, VIADUCTO, EJE VIAL, CAMINO, AMPLIACION / AMP,
PERIFERICO, ANILLO, LATERAL, COLECTOR, CARRIL, VIA RAPIDA, KILOMETRO / KM.

═══ ADDRESS NUMBER FORMATS — many Mexican addresses use ONE of these patterns ═══
1. Traditional: "CALLE NOMBRE 123 INT 4"   → numeroExterior="123", numeroInterior="4"
2. Manzana/Lote: "CALLE NOMBRE MZ 12 LT 9" → manzana="12", lote="9"
3. Edificio/Depto: "AV X #45, EDIF B, DEPTO 302, PISO 3" → numeroExterior="45", edificio="B", departamento="302", piso="3"
4. Supermanzana (Cancún): "SM 25, MZ 4, LT 7" → supermanzana="25", manzana="4", lote="7"
5. KM (carretera): "CARRETERA MEX-PUE KM 25.5" → kilometro="25.5"
6. Sin número: "S/N" → numeroExterior="S/N"

═══ EXTRACTION RULES ═══
- Read EXACTLY as printed. Do NOT abbreviate or expand.
- Put the FULL street identifier in "calle" (e.g. "CALZADA SAN LORENZO" or "AV CONSTITUCION 1917")
- Put NUMBERS in separate fields (numeroExterior, numeroInterior, manzana, lote, etc.)
- If "MZ 12 LT 9" appears, leave numeroExterior empty and fill manzana/lote
- If colonia starts with "COL", "FRACC", "U.HAB.", etc., include that prefix
- delegacion = alcaldía/municipio (e.g. IZTAPALAPA, ATIZAPAN, MONTERREY)
- ciudad = city or state code (CDMX, MEX, JAL, NL)
- Detect references between streets if printed: "ENTRE X Y Y"

═══ OUTPUT (use "" for missing fields) ═══

{
  "nombres": "",
  "apellidoPaterno": "",
  "apellidoMaterno": "",
  "calle": "full street name WITH prefix (AV/CALLE/BLVD/etc.)",
  "tipoVialidad": "AV | CALLE | BLVD | CDA | CALZ | PROL | CARR | etc.",
  "numeroExterior": "outdoor number, or 'S/N' if none, or empty if uses MZ/LT",
  "numeroInterior": "indoor/apt number",
  "manzana": "manzana (MZ) — only if address uses MZ/LT format",
  "lote": "lote (LT) — only if address uses MZ/LT format",
  "supermanzana": "SM number — Quintana Roo addresses",
  "edificio": "building name/letter (EDIF, ED)",
  "departamento": "apartment number (DEPTO, DPTO)",
  "piso": "floor (P, PISO)",
  "torre": "tower name/number",
  "kilometro": "KM if address is on a highway",
  "entreCalle1": "first cross street (if 'ENTRE X Y Y' is printed)",
  "entreCalle2": "second cross street",
  "colonia": "colonia / fraccionamiento / unidad habitacional WITH prefix if any",
  "codigoPostal": "5-digit postal code",
  "delegacion": "alcaldía / municipio",
  "ciudad": "city or state",
  "proveedor": "company: CFE, Izzi, Totalplay, Telmex, Megacable, etc.",
  "rawText": "all visible text exactly as it appears"
}

Do NOT include explanations, markdown, or text outside the JSON.`;

const SIAC_PROMPT = `You are an OCR system reading a SIAC (Telmex internal system) confirmation screenshot.

This screen confirms that a sale was registered. Typical fields shown:
- "Folio SIAC:" followed by 8-10 digit number
- "Servicio solicitado:" followed by a 3-4 digit code
- "Datos de contacto" with the customer's full name
- "Celular de contacto" with 10-digit phone
- "Correo electrónico" with an email address

Extract ONLY these fields. Respond with valid JSON (use "" if not found):

{
  "folioSiac": "Folio SIAC number, e.g. 151500304",
  "servicio": "service code, e.g. 389",
  "nombreCompleto": "customer full name as shown",
  "celular": "10-digit phone number",
  "correo": "email address",
  "gastosInstalacion": "installation fees text",
  "rawText": "all visible text"
}

Do NOT include explanations, markdown, or text outside the JSON.`;

const PROMPTS: Record<OcrDocType, string> = {
  ine: INE_PROMPT,
  comprobante: COMPROBANTE_PROMPT,
  siac: SIAC_PROMPT,
};

// ─── UTILS ───────────────────────────────────────────────────────────────────

function stripDataUrl(base64: string): string {
  return base64.replace(/^data:image\/[a-z+]+;base64,/, '');
}

function detectMediaType(base64Original: string): string {
  const m = base64Original.match(/^data:(image\/[a-z+]+);base64,/);
  return m ? m[1] : 'image/jpeg';
}

function parseJsonResponse(raw: string): Record<string, string> {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return {};
  try {
    const obj = JSON.parse(match[0]);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timeout (${ms}ms)`)), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

// ─── VALIDACIÓN DE OUTPUT (rechaza basura, fuerza fallback) ──────────────────

// CURP estricto: 18 caracteres exactos
const CURP_RE        = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/;
// CURP permisivo: 17-19 chars (a veces los modelos agregan/omiten un caracter al final).
// El usuario puede corregir manualmente si es necesario — mejor mostrar datos imperfectos
// que rechazar y forzar al usuario a empezar de cero.
const CURP_LOOSE_RE  = /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d{0,2}[A-Z]?$/;
const CP_RE          = /^\d{5}$/;
const PHONE_RE       = /^\d{10}$/;
const FOLIO_SIAC_RE  = /^\d{6,12}$/;

/**
 * Normaliza CURP: limpia espacios y trunca a 18 caracteres si tiene más.
 */
function normalizeCurp(curp: string): string {
  const cleaned = curp.replace(/\s/g, '').toUpperCase();
  // Si tiene 19 chars y los primeros 18 son válidos, truncar
  if (cleaned.length === 19 && CURP_RE.test(cleaned.slice(0, 18))) {
    return cleaned.slice(0, 18);
  }
  return cleaned;
}

/**
 * Devuelve true si el output del modelo parece coherente con el tipo de documento.
 * Si devuelve false, el orquestador descarta el resultado y prueba el siguiente proveedor.
 *
 * FILOSOFÍA: Ser permisivo. Si el modelo detectó nombres+apellidos, aceptar aunque el
 * CURP no sea perfecto — el usuario puede corregir un caracter, pero NO quiere re-capturar
 * todo desde cero. La cascada solo debe rechazar respuestas claramente basura.
 */
function validateFields(docType: OcrDocType, fields: Record<string, string>): { ok: boolean; reason?: string } {
  if (docType === 'ine') {
    // Normalizar CURP si existe (corrige 19 chars → 18)
    if (fields.curp) {
      fields.curp = normalizeCurp(fields.curp);
    }
    // CURP: rechazar SOLO si está claramente mal (no encaja ni en regex permisivo)
    if (fields.curp && !CURP_LOOSE_RE.test(fields.curp)) {
      return { ok: false, reason: `CURP inválido: "${fields.curp}"` };
    }
    // CP: solo validar si tiene exactamente 5 dígitos o menos (truncar/aceptar parcial)
    if (fields.codigoPostal && fields.codigoPostal.length > 5) {
      fields.codigoPostal = fields.codigoPostal.replace(/\D/g, '').slice(0, 5);
    }
    // Aceptar si HAY al menos un campo útil (nombre O apellido O CURP)
    const hasUsefulData = fields.nombres || fields.apellidoPaterno || fields.apellidoMaterno || fields.curp;
    if (!hasUsefulData) {
      return { ok: false, reason: 'Sin datos detectados' };
    }
  }
  if (docType === 'siac') {
    if (fields.folioSiac && !FOLIO_SIAC_RE.test(fields.folioSiac)) {
      return { ok: false, reason: `Folio SIAC inválido: "${fields.folioSiac}"` };
    }
    if (fields.celular && !PHONE_RE.test(fields.celular)) {
      return { ok: false, reason: `Celular inválido: "${fields.celular}"` };
    }
  }
  if (docType === 'comprobante') {
    if (fields.codigoPostal && !CP_RE.test(fields.codigoPostal)) {
      return { ok: false, reason: `CP inválido: "${fields.codigoPostal}"` };
    }
  }
  return { ok: true };
}

// ─── PROVIDER 1: GPT-4o-mini ─────────────────────────────────────────────────

async function callOpenAi(prompt: string, base64Images: string[]): Promise<string> {
  if (!OPENAI_API_KEY) throw new Error('OPENAI_API_KEY no configurada');

  const imageBlocks = base64Images.map(b64 => {
    const mediaType = detectMediaType(b64);
    const data      = stripDataUrl(b64);
    return {
      type: 'image_url' as const,
      image_url: { url: `data:${mediaType};base64,${data}`, detail: 'high' as const },
    };
  });

  const res = await withTimeout(
    fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: [{
          role: 'user',
          content: [{ type: 'text', text: prompt }, ...imageBlocks],
        }],
        response_format: { type: 'json_object' },
        temperature: 0.0,
        max_tokens: 2000,
      }),
    }),
    TIMEOUT_MS_LLM,
    'OpenAI'
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`OpenAI ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json() as any;
  return data?.choices?.[0]?.message?.content || '';
}

// ─── PROVIDER 2: Gemini 1.5 Pro ──────────────────────────────────────────────

async function callGemini(prompt: string, base64Images: string[]): Promise<string> {
  if (!GEMINI_API_KEY) throw new Error('GEMINI_API_KEY no configurada');

  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

  // Convertir base64 a formato que Gemini espera
  const parts: any[] = [];

  for (const b64 of base64Images) {
    const mediaType = detectMediaType(b64);
    const data = stripDataUrl(b64);
    parts.push({
      inlineData: {
        mimeType: mediaType,
        data: data,
      },
    });
  }

  // Agregar el prompt al final
  parts.push({ text: prompt });

  // Retry hasta 2 veces en caso de 503 (alta demanda momentánea)
  const MAX_RETRIES = 2;
  let lastError: any = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await withTimeout(
        model.generateContent({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.0,
            maxOutputTokens: 2000,
          },
        }),
        TIMEOUT_MS_LLM,
        'Gemini'
      );

      const text = res.response.text();
      if (!text) throw new Error('Gemini devolvió respuesta vacía');
      return text;
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || err);
      // Solo reintentar en 503 (overloaded), 429 (rate limit) — NO en otros errores
      const isRetryable = /503|429|overloaded|currently experiencing|high demand/i.test(msg);
      if (!isRetryable || attempt >= MAX_RETRIES) throw err;
      // Backoff exponencial: 1s, 2s
      const waitMs = 1000 * Math.pow(2, attempt);
      console.warn(`[Gemini] Reintento ${attempt + 1}/${MAX_RETRIES} en ${waitMs}ms (${msg.slice(0, 80)})`);
      await new Promise(r => setTimeout(r, waitMs));
    }
  }
  throw lastError;
}

// ─── PROVIDER 3: Ollama (local/remoto) ──────────────────────────────────────

async function callOllama(prompt: string, base64Images: string[]): Promise<string> {
  if (!OLLAMA_URL) throw new Error('OLLAMA_URL no configurada');

  // Ollama espera el base64 PURO (sin prefijo data:image/...;base64,)
  const imageBlocks = base64Images.map(b64 => stripDataUrl(b64));

  const payload: any = {
    model: OLLAMA_MODEL,
    prompt: prompt,
    stream: false,
    images: imageBlocks,
    options: {
      temperature: 0.0,
      num_predict: 2000,
    },
  };

  const res = await withTimeout(
    fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(OLLAMA_API_KEY && { 'Authorization': `Bearer ${OLLAMA_API_KEY}` }),
      },
      body: JSON.stringify(payload),
    }),
    TIMEOUT_MS_LLM * 3, // Ollama local puede tardar más en primera ejecución
    'Ollama'
  );

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Ollama ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = await res.json() as any;
  return data?.response || '';
}

// ─── PROVIDER 4: Tesseract.js (delegado a ocr-tesseract.ts) ──────────────────

async function callTesseract(docType: OcrDocType, base64Images: string[]): Promise<{ text: string; fields: Record<string, string> }> {
  // Tesseract solo procesa 1 imagen a la vez — recorremos y mergeamos los campos
  const merged: Record<string, string> = {};
  const texts: string[] = [];
  const runner = docType === 'ine'
    ? runTesseractIne
    : docType === 'comprobante'
      ? runTesseractComprobante
      : runTesseractSiac;
  for (const b64 of base64Images) {
    const stripped = stripDataUrl(b64);
    const r = await withTimeout(runner(stripped), TIMEOUT_MS_TESSERACT, 'Tesseract');
    texts.push(r.text);
    for (const [k, v] of Object.entries(r.fields)) {
      if (v && (!merged[k] || v.length > merged[k].length)) merged[k] = v;
    }
  }
  return { text: texts.join('\n---\n'), fields: merged };
}

// ─── ORQUESTADOR CON FALLBACK ────────────────────────────────────────────────

const PROVIDER_ORDER: OcrProvider[] = (() => {
  // Permite forzar el orden vía OCR_PRIMARY
  // Default: gemini (rápido + retry) → openai → tesseract → ollama (lento, último recurso)
  // Ollama está al final porque procesar INE de alta resolución puede tardar 2+ minutos.
  const all: OcrProvider[] = ['gemini', 'openai', 'tesseract', 'ollama'];
  if (OCR_PRIMARY === 'openai') return ['openai', 'gemini', 'tesseract', 'ollama'];
  if (OCR_PRIMARY === 'ollama') return ['ollama', 'gemini', 'openai', 'tesseract'];
  if (OCR_PRIMARY === 'tesseract') return ['tesseract', 'gemini', 'openai', 'ollama'];
  return all;
})();

async function tryProvider(provider: OcrProvider, docType: OcrDocType, images: string[]): Promise<OcrResult> {
  const t0 = Date.now();
  const prompt = PROMPTS[docType];

  if (provider === 'gemini') {
    const raw = await callGemini(prompt, images);
    if (!raw) throw new Error('Gemini devolvió respuesta vacía');
    const fields = parseJsonResponse(raw);
    const text = fields.rawText || raw;
    delete fields.rawText;
    return { text, fields, provider, model: GEMINI_MODEL, durationMs: Date.now() - t0 };
  }

  if (provider === 'openai') {
    const raw = await callOpenAi(prompt, images);
    if (!raw) throw new Error('OpenAI devolvió respuesta vacía');
    const fields = parseJsonResponse(raw);
    const text = fields.rawText || raw;
    delete fields.rawText;
    return { text, fields, provider, model: OPENAI_MODEL, durationMs: Date.now() - t0 };
  }

  if (provider === 'ollama') {
    const raw = await callOllama(prompt, images);
    if (!raw) throw new Error('Ollama devolvió respuesta vacía');
    const fields = parseJsonResponse(raw);
    const text = fields.rawText || raw;
    delete fields.rawText;
    return { text, fields, provider, model: OLLAMA_MODEL, durationMs: Date.now() - t0 };
  }

  // tesseract
  const { text, fields } = await callTesseract(docType, images);
  return { text, fields, provider, model: 'tesseract-spa', durationMs: Date.now() - t0 };
}

export async function runOcrWithFallback(docType: OcrDocType, images: string | string[]): Promise<OcrResult> {
  const imgs = Array.isArray(images) ? images : [images];
  if (imgs.length === 0) throw new Error('No se proporcionaron imágenes');

  const errors: string[] = [];

  for (const provider of PROVIDER_ORDER) {
    if (provider === 'gemini' && !GEMINI_API_KEY) { errors.push('gemini: sin API key'); continue; }
    if (provider === 'openai' && !OPENAI_API_KEY) { errors.push('openai: sin API key'); continue; }
    if (provider === 'ollama' && !OLLAMA_URL) { errors.push('ollama: sin URL configurada'); continue; }

    try {
      const result = await tryProvider(provider, docType, imgs);

      // Validación de output — si parece basura, intentamos el siguiente proveedor
      const valid = validateFields(docType, result.fields);
      if (!valid.ok) {
        console.warn(`[OCR-${docType}] ${provider} output rechazado: ${valid.reason}`);
        errors.push(`${provider} output inválido (${valid.reason})`);
        continue;
      }

      if (errors.length) result.fallbackReason = errors.join(' | ');
      console.log(`[OCR-${docType}] ${provider} OK in ${result.durationMs}ms (${Object.keys(result.fields).length} fields)`);
      return result;
    } catch (err: any) {
      const msg = err?.message || String(err);
      console.warn(`[OCR-${docType}] ${provider} falló: ${msg}`);
      errors.push(`${provider}: ${msg}`);
    }
  }

  throw new Error(`Todos los proveedores OCR fallaron — ${errors.join(' | ')}`);
}

// ─── API PÚBLICA ─────────────────────────────────────────────────────────────

export async function runIneOcr(images: string | string[]): Promise<OcrResult> {
  return runOcrWithFallback('ine', images);
}

export async function runComprobanteOcr(images: string | string[]): Promise<OcrResult> {
  return runOcrWithFallback('comprobante', images);
}

export async function runSiacOcr(images: string | string[]): Promise<OcrResult> {
  return runOcrWithFallback('siac', images);
}

export async function checkOcrStatus() {
  return {
    primary: PROVIDER_ORDER[0],
    order: PROVIDER_ORDER,
    providers: {
      gemini:    { configured: !!GEMINI_API_KEY,   model: GEMINI_MODEL },
      openai:    { configured: !!OPENAI_API_KEY,    model: OPENAI_MODEL },
      ollama:    { configured: !!OLLAMA_URL,        model: OLLAMA_MODEL, url: OLLAMA_URL },
      tesseract: { configured: true,                model: 'tesseract-spa (local)' },
    },
  };
}
