import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import mongoose from 'mongoose';
import { auth, requireRole } from './auth.js';
import { commands } from './commands.js';
import { customer } from './customer.js';
import { business } from './business.js';
import { evalRoute } from './evalroute.js';
import { initRealtime } from './realtime.js';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { startConsumers } from './consumers.js';
for (const k of ['MONGO_URL', 'ACCESS_SECRET', 'REFRESH_SECRET']) if (!process.env[k]) throw new Error(`Missing ${k}`);
const app = express();
app.use(helmet(), cors({ origin: process.env.CORS_ORIGIN }), express.json({ limit: '20kb' }));
app.use(express.static('public'));
app.use((req, res, next) => { req.id = randomUUID(); res.setHeader('X-Request-Id', req.id); next(); }); // follows the request into Kafka events
app.use('/auth', auth);
app.use('/commands', requireRole('owner'), commands);
if (process.env.EVAL_MODE === '1') app.use('/eval', requireRole('owner'), evalRoute); // test tool, off by default
app.use('/business', requireRole('owner'), business);
app.use('/customer', requireRole('customer'), customer);
app.use((err, req, res, next) => { console.error(err.message); res.status(err.status || 500).json({ error: err.status === 413 ? 'Recording too long' : 'Something went wrong' }); });
await mongoose.connect(process.env.MONGO_URL);
const server = http.createServer(app);
initRealtime(server);
server.listen(process.env.PORT || 3000, () => console.log('API running'));
startConsumers(); // runs in the background; the API works even if Kafka is down
