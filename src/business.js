// Onboarding: language (chosen from buttons in their own script) and business name (spoken).
import express, { Router } from 'express';
import { Business } from './models.js';
import { currentTenant } from './tenant.js';
import { transcribe, validAudio, LANGS } from './stt.js';
export const business = Router();
const mine = () => ({ tenantId: currentTenant() }); // the tenant always comes from the verified token
business.get('/me', async (req, res) => { const b = await Business.findOne(mine()); res.json({ name: b?.name ?? null, language: b?.language ?? null }); });
business.post('/setup', async (req, res) => {
  const language = String(req.body?.language);
  if (!LANGS.includes(language)) return res.status(400).json({ error: 'Language not supported' });
  await Business.updateOne(mine(), { language }, { upsert: true });
  res.json({ ok: true });
});
business.post('/name', express.raw({ type: 'audio/*', limit: '1mb' }), async (req, res) => {
  const lang = String(req.query.lang);
  if (!validAudio(req.body) || !LANGS.includes(lang)) return res.status(400).json({ error: 'Audio not valid. Please try again.' });
  let r;
  try { r = await transcribe(req.body, lang); } catch (e) { console.error('STT failed:', e.message); return res.status(502).json({ error: 'Speech service failed. Please try again.' }); }
  const name = (r.transcript || '').trim().slice(0, 60);
  if (!name) return res.status(422).json({ error: 'I could not hear you clearly. Please repeat.' });
  await Business.updateOne(mine(), { name }, { upsert: true });
  res.json({ name });
});
