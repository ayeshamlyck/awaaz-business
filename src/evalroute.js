// Evaluation helper (EVAL_MODE=1 only): runs speech-to-text + understanding on a recording, but executes NOTHING and stores NOTHING.
import express, { Router } from 'express';
import { transcribe, validAudio, LANGS } from './stt.js';
import { interpret } from './llm.js';
import { Actions } from './actions.js';
export const evalRoute = Router();
evalRoute.post('/run', express.raw({ type: 'audio/*', limit: '1mb' }), async (req, res) => {
  const lang = String(req.query.lang);
  if (!validAudio(req.body) || !LANGS.includes(lang)) return res.status(400).json({ error: 'Audio or language not valid' });
  const t0 = Date.now();
  try {
    const r = await transcribe(req.body, lang);
    const i = await interpret(r.english || r.transcript, lang);
    const parsed = Actions.safeParse(i.actions);
    res.json({ transcript: r.transcript, confidence: r.confidence, question: i.question, actions: parsed.success ? parsed.data : null, source: i.source, ms: Date.now() - t0 });
  } catch (e) { console.error('eval failed:', e.message); res.status(502).json({ error: 'Pipeline failed' }); }
});
