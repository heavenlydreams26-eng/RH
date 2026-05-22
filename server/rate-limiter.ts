/**
 * Crea un middleware de rate-limiting ligero en memoria nativa.
 * @param maxRequests Número máximo de peticiones permitidas en la ventana de tiempo.
 * @param windowMs Duración de la ventana de tiempo en milisegundos.
 */
export function createRateLimiter(maxRequests: number, windowMs: number) {
  const requests = new Map<string, number[]>();

  return (req: any, res: any, next: any) => {
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    
    let timestamps = requests.get(ip) || [];
    
    // Filtrar peticiones fuera del rango de la ventana de tiempo
    timestamps = timestamps.filter(time => now - time < windowMs);
    
    if (timestamps.length >= maxRequests) {
      return res.status(429).json({
        error: 'Demasiadas peticiones desde esta IP. Por favor, inténtalo de nuevo más tarde.',
        code: 'TOO_MANY_REQUESTS'
      });
    }
    
    timestamps.push(now);
    requests.set(ip, timestamps);
    next();
  };
}
