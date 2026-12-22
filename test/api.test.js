import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import request from 'supertest';

// Separate DB: NEVER point the tests at production data. The dbName always gets replaced.
const dbName = 'awaaz_test_' + randomUUID().replaceAll('-', '');
const base = process.env.MONGO_TEST_URL || 'mongodb://127.0.0.1:27017';
const codes = new Map();
let app, models, runAsTenant, closeCache;
const ownerPhone = '03001111111', secondPhone = '03002222222', customerPhone = '03003333333';
let owner, second, customer;
before(async () => {
  process.env.ACCESS_SECRET = 'isolated-test-access-secret-only';
  process.env.REFRESH_SECRET = 'isolated-test-refresh-secret-only';
  process.env.KAFKA_DISABLED = '1';
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  delete process.env.GROQ_API_KEY;
  const { createApp } = await import('../src/app.js');
  models = await import('../src/models.js');
  ({ runAsTenant } = await import('../src/tenant.js'));
  ({ closeCache } = await import('../src/cache.js'));
  await mongoose.connect(base, { dbName, serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(models).map(Model => Model.init()));
  app = createApp({ sendOtp: (phone, code) => codes.set(phone, code) });
});
after(async () => {
  // Drop only the random database specifically created for this run.
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  closeCache?.();
});
const login = async phone => {
  await request(app).post('/auth/otp').send({ phone }).expect(200);
  const code = codes.get(phone);
  assert.match(code, /^\d{6}$/);
  const user = await request(app).post('/auth/verify').send({ phone, code }).expect(200);
  await request(app).post('/auth/verify').send({ phone, code }).expect(401);
  return user.body;
};
const post = (user, path, data = {}) => request(app).post(path).set('Authorization', 'Bearer ' + user.access).send(data);
const get = (user, path) => request(app).get(path).set('Authorization', 'Bearer ' + user.access);
async function pending(user, text) { return (await post(user, '/commands/text', { text }).expect(200)).body; }
async function act(user, text) {
  const cmd = await pending(user, text);
  const res = await post(user, '/commands/' + cmd.id + '/confirm').expect(200);
  assert.equal(res.body.status, 'done', JSON.stringify(res.body));
  return res.body.results;
}
test('authentication, OTP hash, single use, refresh, required role and validation', async () => {
  await request(app).post('/auth/otp').send({ phone: 'bad' }).expect(400);
  await request(app).get('/commands/invoices').expect(401);
  await request(app).post('/auth/otp').send({ phone: '03009999998' }).expect(200);
  const stored = await models.Otp.findOne({ phone: '03009999998' });
  assert.notEqual(stored.hash, codes.get('03009999998'));
  const wrong = codes.get('03009999998') === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) await request(app).post('/auth/verify').send({ phone: '03009999998', code: wrong }).expect(401);
  await request(app).post('/auth/verify').send({ phone: '03009999998', code: codes.get('03009999998') }).expect(401);
  owner = await login(ownerPhone);
  second = await login(secondPhone);
  assert.equal(owner.role, 'owner');
  await request(app).post('/auth/refresh').send({ refresh: owner.refresh }).expect(200);
  await request(app).get('/commands/invoices').set('Authorization', 'Bearer ' + owner.refresh).expect(401);
  await post(owner, '/commands/text', { text: {} }).expect(400);
  await post(owner, '/commands/not-an-id/confirm').expect(400);
});
test('all seven action types work after confirmation, and the customer can read records', async () => {
  await post(owner, '/business/setup', { language: 'ur' }).expect(200);
  const cmd = await pending(owner, 'Add a new customer, Ahmed, phone number ' + customerPhone);
  // Nothing is created before confirmation.
  assert.equal(await models.Customer.collection.countDocuments({ phone: customerPhone }), 0);
  await post(owner, '/commands/' + cmd.id + '/confirm').expect(200);
  await post(owner, '/commands/' + cmd.id + '/confirm').expect(409);
  await act(owner, 'Send an invoice of Rs. 5000 to Ahmed for the sewing machine');
  await act(owner, 'Ahmed has paid 1000');
  await act(owner, 'Add 50 packets of tea at 400 each');
  await act(owner, 'Remind Ahmed about his pending payment');
  await act(owner, 'Give Ahmed 500 off');
  assert.match((await act(owner, 'How much did I sell today?'))[0], /4500/);
  const invoices = (await get(owner, '/commands/invoices').expect(200)).body;
  assert.equal(invoices[0].total, 4500);
  assert.equal(invoices[0].paid, 1000);
  assert.equal(invoices[0].status, 'partly_paid');
  const summary = (await get(owner, '/commands/summary').expect(200)).body;
  assert.equal(summary.pendingDues, 3500);
  customer = await login(customerPhone);
  assert.equal(customer.role, 'customer');
  const portal = (await get(customer, '/customer/me').expect(200)).body;
  assert.equal(portal.invoices.length, 1);
  assert.equal(portal.payments.length, 1);
  assert.ok(portal.notifications.length >= 3);
  await get(customer, '/commands/invoices').expect(403);
  await get(customer, '/commands/history').expect(403);
  const history = (await get(owner, '/commands/history').expect(200)).body;
  assert.equal(history.length, 7);
  assert.ok(history.every(x => x.status === 'done' && x.transcript));
});
test('tenant isolation: independent lists, forbidden command IDs, spoofed header, context refusal, immutable tenant field', async () => {
  const first = (await get(owner, '/commands/invoices').expect(200)).body;
  assert.equal(first.length, 1);
  assert.equal((await get(second, '/commands/invoices').expect(200)).body.length, 0);
  assert.deepEqual((await get(second, '/commands/history').expect(200)).body, []);
  const cmd = await pending(owner, 'Ahmed has paid 100');
  await post(second, '/commands/' + cmd.id + '/confirm').expect(409);
  await post(second, '/commands/' + cmd.id + '/cancel').expect(409);
  const ownerUser = await models.User.findOne({ phone: ownerPhone });
  const secondUser = await models.User.findOne({ phone: secondPhone });
  assert.deepEqual((await get(second, '/commands/invoices').set('X-Tenant-Id', String(ownerUser.tenantId)).expect(200)).body, []);
  await assert.rejects(models.Invoice.find().exec(), /No tenant context/);
  await assert.rejects(runAsTenant(secondUser.tenantId, () => models.Invoice.updateOne({}, { $set: { tenantId: ownerUser.tenantId } }).exec()), /Tenant field cannot change/);
  assert.equal(await runAsTenant(secondUser.tenantId, () => models.Invoice.findById(first[0]._id).exec()), null);
  await post(owner, '/commands/' + cmd.id + '/cancel').expect(200);
  await post(owner, '/commands/' + cmd.id + '/confirm').expect(409);
});
test('tenant isolation: same phone permitted per business and customer only sees own linked records', async () => {
  await act(second, 'Add a new customer, Ahmed, phone number ' + customerPhone);
  await act(second, 'Send an invoice of Rs. 200 to Ahmed for the test item');
  const inv = (await get(second, '/commands/invoices').expect(200)).body;
  assert.equal(inv[0].number, 1);
  assert.equal((await get(owner, '/commands/invoices').expect(200)).body.length, 1);
  assert.equal((await get(customer, '/customer/me').expect(200)).body.invoices.length, 2);
  await post(owner, '/commands/text', { text: 'Send an invoice of Rs. 100 to Nobody for a test' }).expect(422);
  const history = (await get(owner, '/commands/history').expect(200)).body;
  assert.ok(history.some(x => x.status === 'rejected' && x.errorCode === 'unknown_customer'));
  assert.ok(history.some(x => x.status === 'cancelled'));
  assert.equal((await get(second, '/commands/history').expect(200)).body.length, 2);
});
test('headers, request id, audio upload limits and error handling', async () => {
  const h = await request(app).get('/health').expect(200);
  assert.ok(h.headers['content-security-policy']);
  assert.ok(h.headers['x-content-type-options']);
  assert.ok(h.headers['x-request-id']);
  assert.equal(h.headers['x-powered-by'], undefined);
  await request(app).post('/commands/audio?lang=ur').set('Authorization', 'Bearer ' + owner.access).set('Content-Type', 'audio/webm').send(Buffer.alloc(200)).expect(400);
  await request(app).post('/commands/audio?lang=ur').set('Authorization', 'Bearer ' + owner.access).set('Content-Type', 'audio/webm').send(Buffer.alloc(1_100_000)).expect(413);
});
