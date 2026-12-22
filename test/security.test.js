import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, utimes, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyAccess } from '../src/auth.js';
import { runAsTenant } from '../src/tenant.js';
import { Invoice } from '../src/models.js';
import { sweepAudio, RETENTION_MS } from '../src/audio-retention.js';
import jwt from 'jsonwebtoken';
const id = '507f1f77bcf86cd799439011';
test('JWT refuses refresh token, malformed tenant, and wrong signature', () => {
  process.env.ACCESS_SECRET = 'unit-test-secret-do-not-use-in-production';
  const c = { sub: id, phone: '03001234567', role: 'owner', tenantId: id };
  assert.equal(verifyAccess(jwt.sign({ ...c, kind: 'access' }, process.env.ACCESS_SECRET)).tenantId, id);
  assert.throws(() => verifyAccess(jwt.sign({ ...c, kind: 'refresh' }, process.env.ACCESS_SECRET)));
  assert.throws(() => verifyAccess(jwt.sign({ ...c, tenantId: 'bad', kind: 'access' }, process.env.ACCESS_SECRET)));
  assert.throws(() => verifyAccess(jwt.sign({ ...c, kind: 'access' }, 'wrong')));
});
test('tenant context rejects missing or invalid identifiers', () => {
  assert.throws(() => runAsTenant(undefined, () => {}), /No tenant context/);
  assert.throws(() => runAsTenant('bogus', () => {}), /No tenant context/);
});
test('tenant reassignment is refused before querying MongoDB', async () => {
  await assert.rejects(runAsTenant(id, () => Invoice.updateOne({}, { $set: { tenantId: '507f1f77bcf86cd799439022' } }).exec()), /Tenant field cannot change/);
});
test('orphan raw audio is removed, recent and unrelated files stay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'awaaz-retention-test-'));
  try {
    const old = join(dir, id + '.webm');
    const recent = '507f1f77bcf86cd799439022.webm';
    await writeFile(old, 'synthetic audio');
    await writeFile(join(dir, recent), 'synthetic audio');
    await writeFile(join(dir, 'notes.txt'), 'not audio');
    const time = new Date(Date.now() - RETENTION_MS - 1000);
    await utimes(old, time, time);
    assert.equal(await sweepAudio(dir), 1);
    assert.deepEqual((await readdir(dir)).sort(), [recent, 'notes.txt'].sort());
  } finally { await rm(dir, { recursive: true, force: true }); }
});
