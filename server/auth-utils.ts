import * as crypto from 'crypto';

const SECRET = process.env.JWT_SECRET || 'heavenlydreams-super-secure-key-2026';

function base64urlEncode(str: string | Buffer): string {
  const buf = typeof str === 'string' ? Buffer.from(str) : str;
  return buf.toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64urlDecode(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf8');
}

/**
 * Genera un token JWT firmado con HMAC-SHA256 nativo de Node.js.
 */
export function generateToken(payload: any, expiresInSeconds: number = 24 * 60 * 60): string {
  const header = { alg: 'HS256', typ: 'JWT' };
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const fullPayload = { ...payload, exp };

  const encodedHeader = base64urlEncode(JSON.stringify(header));
  const encodedPayload = base64urlEncode(JSON.stringify(fullPayload));

  const signatureInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto.createHmac('sha256', SECRET).update(signatureInput).digest();
  const encodedSignature = base64urlEncode(signature);

  return `${signatureInput}.${encodedSignature}`;
}

/**
 * Verifica un token JWT nativo de Node.js y retorna su contenido si es válido.
 */
export function verifyToken(token: string): any {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const signatureInput = `${encodedHeader}.${encodedPayload}`;
    const calculatedSignature = crypto.createHmac('sha256', SECRET).update(signatureInput).digest();
    const expectedSignature = base64urlEncode(calculatedSignature);

    const sigBuf = Buffer.from(encodedSignature);
    const expBuf = Buffer.from(expectedSignature);
    if (sigBuf.length !== expBuf.length) return null;
    
    const isSignatureValid = crypto.timingSafeEqual(sigBuf, expBuf);
    if (!isSignatureValid) return null;

    const payload = JSON.parse(base64urlDecode(encodedPayload));
    if (payload.exp && Date.now() / 1000 > payload.exp) {
      return null; // Expirado
    }
    return payload;
  } catch (err) {
    return null;
  }
}

/**
 * Genera un hash scrypt seguro con una sal aleatoria de 128 bits (16 bytes).
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/**
 * Verifica si una contraseña coincide con su hash scrypt guardado en la DB de forma timing-safe.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hash] = parts;
    
    const calculatedHash = crypto.scryptSync(password, salt, 64).toString('hex');
    const calcBuf = Buffer.from(calculatedHash, 'hex');
    const expectedBuf = Buffer.from(hash, 'hex');
    
    if (calcBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(calcBuf, expectedBuf);
  }
  
  return false;
}
