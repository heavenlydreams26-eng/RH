import { verifyToken } from './auth-utils';

/**
 * Middleware de Express para validar tokens JWT en peticiones /api/*.
 * Permite acceso libre a /api/auth/login y POST /api/users (cuando proviene de registro público).
 */
export function authMiddleware(req: any, res: any, next: any) {
  // Nota: si se registra como app.use('/api', authMiddleware), req.path será relativo a /api.
  // Por ejemplo, '/api/auth/login' se evaluará como '/auth/login'.
  const path = req.path;
  const method = req.method;

  // Permite el inicio de sesión
  if (path === '/auth/login' && method === 'POST') {
    return next();
  }

  // Permite el registro público de nuevos usuarios
  if (path === '/users' && method === 'POST' && req.body && req.body.fromRegistration) {
    return next();
  }

  const authHeader = req.headers.authorization || req.headers.Authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Acceso no autorizado. Token no provisto o inválido.' });
  }

  const token = authHeader.substring(7).trim();
  const decoded = verifyToken(token);
  
  if (!decoded) {
    return res.status(401).json({ error: 'Sesión inválida o expirada. Por favor, inicia sesión de nuevo.' });
  }

  // Inyectar información del usuario autenticado en la petición
  req.user = decoded;
  next();
}
