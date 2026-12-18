// Security middleware: HTTP headers and a simple in-memory rate limiter.
export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; " +
    "form-action 'self'; frame-ancestors 'none'"
  );
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

export function rateLimit({ windowMs, max, message = 'คำขอมากเกินไป กรุณาลองใหม่ภายหลัง' }) {
  const hits = new Map();
  let lastSweep = Date.now();
  return (req, res, next) => {
    const now = Date.now();
    if (now - lastSweep > windowMs || hits.size > 10000) {
      lastSweep = now;
      for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      if (hits.size > 10000) hits.clear();
    }
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let rec = hits.get(key);
    if (!rec || rec.reset <= now) {
      rec = { count: 0, reset: now + windowMs };
      hits.set(key, rec);
    }
    rec.count += 1;
    if (rec.count > max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((rec.reset - now) / 1000))));
      return res.status(429).json({ error: message });
    }
    next();
  };
}
