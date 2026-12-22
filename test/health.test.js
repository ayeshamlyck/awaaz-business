import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
test('HTTP headers, request id, blocked unauthorized request and malformed body', async () => {
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  const { createApp } = await import('../src/app.js');
  const { closeCache } = await import('../src/cache.js');
  try {
    const app = createApp();
    const r = await request(app).get('/health').expect(200);
    assert.ok(r.headers['content-security-policy']);
    assert.equal(r.headers['cross-origin-embedder-policy'], 'require-corp');
    assert.match(r.headers['permissions-policy'], /microphone=\(self\)/);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.doesNotMatch(r.headers['content-security-policy'], /unsafe-inline/);
    const script = await request(app).get('/vendor/socket.io.min.js').expect(200);
    assert.equal(script.headers['x-content-type-options'], 'nosniff');
    assert.ok(r.headers['x-request-id']);
    assert.equal(r.headers['x-powered-by'], undefined);
    await request(app).get('/commands/invoices').expect(401);
    await request(app).post('/auth/otp').send({ phone: 'bad' }).expect(400);
  } finally { closeCache(); }
});
