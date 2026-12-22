import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';

const name = 'awaaz_e2e_' + randomUUID().replaceAll('-', '');
const mongo = new URL(process.env.MONGO_TEST_URL || 'mongodb://127.0.0.1:27017');
mongo.pathname = '/' + name;
const port = 3012;
let server, stdout = '';
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 40_000) {
  const end = Date.now() + timeout;
  do { const result = fn(); if (result) return result; await pause(200); } while (Date.now() < end);
  throw new Error('Timed out. Server output: ' + stdout.slice(-2000));
}
test.beforeAll(async () => {
  // Start Docker Kafka/Redis first; stop the normal application so it cannot consume the test events.
  server = spawn(process.execPath, ['src/server.js'], { env: {
    ...process.env, PORT: String(port), MONGO_URL: mongo.toString(),
    ACCESS_SECRET: 'e2e-test-only-access', REFRESH_SECRET: 'e2e-test-only-refresh',
    CORS_ORIGIN: 'http://localhost:' + port, STT_MODE: 'mock', GROQ_API_KEY: '', KAFKA_DISABLED: '0', NODE_ENV: 'test',
    REDIS_URL: 'redis://127.0.0.1:1', EVAL_MODE: '0',
  }, stdio: ['ignore','pipe','pipe'] });
  server.stdout.on('data', b => stdout += b.toString());
  server.stderr.on('data', b => stdout += b.toString());
  await until(() => stdout.includes('API running') && stdout.includes('Kafka consumers running'));
});
test.afterAll(async () => {
  if (server) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    if (server.exitCode === null) { server.kill(); await Promise.race([exited, pause(3000)]); }
  }
  await mongoose.connect(mongo.toString(), { serverSelectionTimeoutMS: 5000 });
  if (mongoose.connection.name === name) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
test('owner logs in, records mock audio, confirms invoice, sees invoice', async ({ page }) => {
  // Stub only the browser audio capture; the real upload, Kafka, validation and executor are exercised.
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => ({ getTracks: () => [{ stop() {} }] }) });
    window.MediaRecorder = class {
      start() {}
      stop() {
        const bytes = new Uint8Array(200);
        bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
        this.ondataavailable({ data: new Blob([bytes], { type: 'audio/webm' }) });
        this.onstop();
      }
    };
  });
  await page.goto('http://localhost:' + port);
  await page.locator('#phone').fill('03008888888');
  await page.locator('#sendCode').click();
  const code = await until(() => stdout.match(/OTP for \*\*\*\*8888: (\d{6})/)?.[1]);
  await page.locator('#code').fill(code);
  await page.locator('#verify').click();
  await page.locator('#langs button[data-l=ur]').click();
  await page.locator('#nameMic').click();
  await page.locator('#nameMic').click();
  await expect(page.locator('#main')).toBeVisible();
  await page.locator('details summary').click();
  await page.locator('#typed').fill('Add a new customer, Ahmed, phone number 03007777777');
  await page.locator('#sendTyped').click();
  await page.locator('#confirm').click();
  await expect(page.locator('#status')).toContainText('Added Ahmed', { timeout: 20000 });
  await page.locator('#mic').click();
  await page.locator('#mic').click();
  await expect(page.locator('#card')).toBeVisible({ timeout: 20000 });
  await page.locator('#confirm').click();
  await expect(page.locator('#history')).toContainText('#1 Ahmed', { timeout: 20000 });
  await expect(page.locator('#history')).toContainText('5000');
});
