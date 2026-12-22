import express from 'express';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cors from 'cors';
import { createAuth, requireRole } from './auth.js';
import { commands } from './commands.js';
import { customer } from './customer.js';
import { business } from './business.js';
import { evalRoute } from './evalroute.js';
import { corsOrigin, limit, logger, requestLog } from './security.js';

export function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestLog);
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(helmet({
    crossOriginEmbedderPolicy: true, strictTransportSecurity: process.env.NODE_ENV === 'production' ? undefined : false,
    contentSecurityPolicy: { directives: { styleSrc: ["'self'"], fontSrc: ["'self'"], upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null } } }),
    cors({ origin: corsOrigin }), express.json({ limit: '20kb' }));
  app.get('/vendor/socket.io.min.js', (req, res) => {
    res.sendFile(fileURLToPath(new URL('../node_modules/socket.io/client-dist/socket.io.min.js', import.meta.url)), { cacheControl: false });
  });
  app.use(express.static('public', { cacheControl: false }));
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use('/auth', createAuth(options));
  app.use('/commands', requireRole('owner'), limit(90), commands);
  if (process.env.EVAL_MODE === '1') app.use('/eval', requireRole('owner'), limit(30), evalRoute);
  app.use('/business', requireRole('owner'), limit(60), business);
  app.use('/customer', requireRole('customer'), limit(90), customer);
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, req, res, next) => {
    const code = err.status === 413 ? 413 : err.status === 400 || err.name === 'CastError' ? 400 : 500;
    logger('http.error', { requestId: req.id, status: code, kind: err.name });
    if (!res.headersSent) res.status(code).json({ error: code === 413 ? 'Recording or request too large' : code === 400 ? 'Invalid request' : 'Something went wrong' });
  });
  return app;
}
