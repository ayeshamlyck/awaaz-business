import mongoose from 'mongoose';
import http from 'node:http';
import { createApp } from './app.js';
import { initRealtime } from './realtime.js';
import { startConsumers } from './consumers.js';
import { startAudioCleanup } from './audio-retention.js';

for (const k of ['MONGO_URL', 'ACCESS_SECRET', 'REFRESH_SECRET']) if (!process.env[k]) throw new Error(`Missing ${k}`);
if (process.env.ACCESS_SECRET === process.env.REFRESH_SECRET) throw new Error('JWT secrets must differ');
await mongoose.connect(process.env.MONGO_URL);
startAudioCleanup();
const server = http.createServer(createApp());
initRealtime(server);
server.listen(process.env.PORT || 3000, () => console.log('API running'));
if (process.env.KAFKA_DISABLED !== '1') startConsumers();
