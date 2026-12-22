import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { Customer, Invoice, Business } from '../src/models.js';
import { runAsTenant } from '../src/tenant.js';

const dbName = 'awaaz_tenant_test_' + randomUUID().replaceAll('-', '');
const tenantA = new mongoose.Types.ObjectId(), tenantB = new mongoose.Types.ObjectId();
let invoice;
before(async () => {
  await mongoose.connect(process.env.MONGO_TEST_URL || 'mongodb://127.0.0.1:27017', { dbName, serverSelectionTimeoutMS: 5000 });
  await Promise.all([Customer.init(), Invoice.init(), Business.init()]);
  await runAsTenant(tenantA, async () => {
    const c = await Customer.create({ name: 'Test A', phone: '03000000001' });
    invoice = await Invoice.create({ number: 1, customerId: c._id, items: [{ name: 'Test', amount: 100 }], total: 100 });
    await Business.create({ name: 'Test A', language: 'ur' });
  });
  await runAsTenant(tenantB, async () => {
    const c = await Customer.create({ name: 'Test B', phone: '03000000001' });
    await Invoice.create({ number: 1, customerId: c._id, items: [{ name: 'Test', amount: 200 }], total: 200 });
    await Business.create({ name: 'Test B', language: 'ur' });
  });
});
after(async () => {
  if (mongoose.connection.readyState === 1 && mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
test('01 A cannot list B invoices', async () => {
  const rows = await runAsTenant(tenantA, () => Invoice.find().exec());
  assert.equal(rows.length, 1); assert.equal(rows[0].total, 100);
});
test('02 B cannot fetch A by ID', async () => {
  assert.equal(await runAsTenant(tenantB, () => Invoice.findById(invoice.id).exec()), null);
});
test('03 B cannot update or delete A invoice', async () => {
  assert.equal((await runAsTenant(tenantB, () => Invoice.updateOne({ _id: invoice._id }, { $set: { total: 999 } }).exec())).matchedCount, 0);
  assert.equal((await runAsTenant(tenantB, () => Invoice.deleteOne({ _id: invoice._id }).exec())).deletedCount, 0);
});
test('04 missing tenant context fails closed for read and write', async () => {
  await assert.rejects(Invoice.find().exec(), /No tenant context/);
  await assert.rejects(Invoice.create({ number: 2, total: 1 }), /No tenant context/);
});
test('05 query cannot reassign tenant field', async () => {
  await assert.rejects(runAsTenant(tenantA, () => Invoice.updateOne({ _id: invoice._id }, { $set: { tenantId: tenantB } }).exec()), /Tenant field cannot change/);
});
test('06 invoice numbers and customer phones can be reused across businesses, not duplicated inside one', async () => {
  assert.equal((await runAsTenant(tenantA, () => Customer.find().exec())).length, 1);
  assert.equal((await runAsTenant(tenantB, () => Customer.find().exec())).length, 1);
  await assert.rejects(runAsTenant(tenantA, () => Customer.create({ name: 'Duplicate', phone: '03000000001' })), /duplicate key/i);
});
test('07 business profiles and aggregates remain scoped', async () => {
  assert.equal((await runAsTenant(tenantA, () => Business.findOne().exec())).name, 'Test A');
  const [r] = await runAsTenant(tenantB, () => Invoice.aggregate([{ $group: { _id: null, total: { $sum: '$total' } } }]).exec());
  assert.equal(r.total, 200);
});
