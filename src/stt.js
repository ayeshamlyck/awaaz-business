// Calls the Python speech helper. Raw audio only lives in a temp folder and is deleted straight after (retention policy).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const run = promisify(execFile);
export const LANGS = ['ur', 'pa', 'ps', 'sd']; // Whisper supports these four; Balochi/Saraiki need another model (later)
const MOCK = 'Send an invoice of Rs. 5,000 to Mr. Ahmed for the sewing machine';
const python = process.env.PYTHON_BIN ||
  (process.platform === 'win32' ? 'speech/venv/Scripts/python.exe' : 'speech/venv/bin/python');
export async function transcribe(audio, lang) {
  if (process.env.STT_MODE !== 'whisper') return { transcript: MOCK, english: MOCK, confidence: 1 }; // mock mode
  const dir = await mkdtemp(path.join(tmpdir(), 'awaaz-'));
  try {
    const file = path.join(dir, 'audio.webm');
    await writeFile(file, audio);
    const { stdout } = await run(python, ['speech/transcribe.py', file, lang], { timeout: 300_000, maxBuffer: 1e6 });
    return JSON.parse(stdout);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
