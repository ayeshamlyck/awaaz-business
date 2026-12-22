// Stage (a): speech-to-text. STT_MODE = groq (Whisper large-v3 on Groq, falls back to the local model) | whisper (local) | mock.
// The worker receives temporary audio; the local path uses an additional temp folder deleted after transcription.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { toShahmukhi } from './llm.js';
const run = promisify(execFile);
export const LANGS = ['ur', 'pa', 'ps', 'sd', 'skr'];
const WHISPER = { skr: process.env.SKR_WHISPER_LANG || 'ur' }; // ur | pa | auto (let Whisper detect) // Saraiki has no Whisper code: the closest supported language is used (accuracy is measured in the report)
export const validAudio = b => Buffer.isBuffer(b) && b.length > 100 && b.readUInt32BE(0) === 0x1a45dfa3; // must look like WebM
const MOCK = 'Send an invoice of Rs. 5,000 to Mr. Ahmed for the sewing machine';
const python = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'speech/venv/Scripts/python.exe' : 'speech/venv/bin/python');
async function groqStt(audio, lang) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type: 'audio/webm' }), 'audio.webm');
  form.append('model', process.env.STT_MODEL || 'whisper-large-v3');
  if (lang !== 'auto') form.append('language', lang);
  form.append('response_format', 'verbose_json'); form.append('temperature', '0');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error('Groq STT HTTP ' + res.status);
  const d = await res.json(); const segs = d.segments || [];
  const conf = segs.length ? Math.exp(segs.reduce((n, s) => n + s.avg_logprob, 0) / segs.length) : 0;
  const text = (d.text || '').trim();
  return { transcript: text, english: '', confidence: +conf.toFixed(2), sttSource: 'groq', sttModel: process.env.STT_MODEL || 'whisper-large-v3' };
}
async function transcribeRaw(audio, rawLang) {
  const lang = WHISPER[rawLang] || rawLang, mode = process.env.STT_MODE;
  if (mode === 'groq' && process.env.GROQ_API_KEY) {
    try { return await groqStt(audio, lang); } catch (e) { console.error('Groq STT failed, using local model:', e.name); }
  }
  if (mode !== 'whisper' && mode !== 'groq') return { transcript: MOCK, english: MOCK, confidence: 1, sttSource: 'mock', sttModel: 'mock' };
  const dir = await mkdtemp(path.join(tmpdir(), 'awaaz-'));
  try {
    const file = path.join(dir, 'audio.webm');
    await writeFile(file, audio);
    const { stdout } = await run(python, ['speech/transcribe.py', file, lang], { timeout: 300_000, maxBuffer: 1e6 });
    return { ...JSON.parse(stdout), sttSource: 'local', sttModel: 'faster-whisper:' + (process.env.WHISPER_MODEL || 'base') };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// For business-name recording only, preserve the display-script conversion; the command pipeline requests raw text and translates separately.
export async function transcribe(audio, lang, { displayScript = true } = {}) {
  const r = await transcribeRaw(audio, lang);
  if (displayScript && /[\u0A00-\u0A7F]/.test(r.transcript)) {
    const original = r.transcript;
    r.transcript = await toShahmukhi(original);
    if (r.english === original) r.english = r.transcript + ' | ' + original;
  }
  return r;
}
