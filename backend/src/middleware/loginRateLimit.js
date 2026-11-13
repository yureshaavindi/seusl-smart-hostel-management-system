import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

export function createLoginRateLimiter({ windowMs = 15 * 60 * 1000, limit = 10 } = {}) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator(request) {
      const role = String(request.body?.role || 'unknown').trim().toLowerCase();
      return `${ipKeyGenerator(request.ip)}:${role}`;
    },
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_request, response) => response.statusCode !== 401,
    handler(request, response) {
      const resetTime = request.rateLimit?.resetTime?.getTime();
      const retryAfterSeconds = Math.max(1, Math.ceil(
        ((resetTime || Date.now() + windowMs) - Date.now()) / 1000
      ));
      response.set('Retry-After', String(retryAfterSeconds));
      response.status(429).json({
        success: false,
        message: 'Too many login attempts. Try again later.',
        retryAfterSeconds
      });
    }
  });
}
