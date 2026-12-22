import os from 'node:os';
import path from 'node:path';
import { readdir, stat, rm } from 'node:fs/promises';
export const AUDIO_DIR = path.join(os.tmpdir(), 'awaaz-audio');
export const RETENTION_MS = 15 * 60_000;
// The worker deletes raw audio on completion. A sweep removes orphaned files, including after restarts.
export async function sweepAudio(dir = AUDIO_DIR, now = Date.now()) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-f\d]{24}\.webm$/i.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    const info = await stat(file).catch(() => null);
    if (info && now - info.mtimeMs >= RETENTION_MS) { await rm(file, { force: true }); count++; }
  }
  return count;
}
export function startAudioCleanup() {
  const sweep = () => sweepAudio().catch(() => console.error(JSON.stringify({ event: 'audio.cleanup_failed' })));
  sweep();
  setInterval(sweep, 60_000).unref();
}
