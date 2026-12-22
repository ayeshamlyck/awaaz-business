// Shared request validation and redacted, structured logs.
import { randomUUID } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
export const phoneOK = p => typeof p === 'string' && /^03\d{9}$/.test(p);
export const objectIdOK = p => typeof p === 'string' && /^[a-f\d]{24}$/i.test(p);
export const logger = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));
// Do not pass arbitrary error messages, bodies, headers, paths or phone numbers into the log.
export function requestLog(req, res, next) {
  req.id = randomUUID(); res.setHeader('X-Request-Id', req.id);
  const t = performance.now();
  res.once('finish', () => logger('http.request', { requestId: req.id, method: req.method, status: res.statusCode, ms: Math.round(performance.now() - t) }));
  next();
}
export const limit = (max, windowMs = 60_000) => rateLimit({
  windowMs, limit: max, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Too many requests. Please try again later.' }),
});
export function corsOrigin(origin, callback) {
  const allowed = (process.env.CORS_ORIGIN || 'http://localhost:3000').split(',').map(x => x.trim());
  if (process.env.NODE_ENV !== 'production') allowed.push('http://localhost:' + (process.env.PORT || 3000), 'http://127.0.0.1:' + (process.env.PORT || 3000));
  // Requests from same-origin pages often send no Origin; CLI clients also have no Origin.
  callback(null, !origin || allowed.includes(origin));
}
