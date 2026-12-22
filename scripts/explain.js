// Index evidence for the report: the same query with and without its index (forced collection scan).
import mongoose from 'mongoose';
import { Invoice } from '../src/models.js';
await mongoose.connect(process.env.MONGO_URL); await Invoice.init();
const sample = await Invoice.collection.findOne({});
if (!sample) { console.log('Create some invoices first.'); process.exit(); }
const t = sample.tenantId;
const queries = {
  'Invoice list (latest 50)': { filter: { tenantId: t }, sort: { number: -1 }, limit: 50 },
  'Unpaid invoices of one customer': { filter: { tenantId: t, customerId: sample.customerId, status: { $ne: 'paid' } } },
  'Invoices created today': { filter: { tenantId: t, createdAt: { $gte: new Date(Date.now() - 864e5) } } },
};
for (const [name, q] of Object.entries(queries)) for (const [label, hint] of [['WITHOUT index', { $natural: 1 }], ['WITH index   ', undefined]]) {
  let c = Invoice.collection.find(q.filter); if (q.sort) c = c.sort(q.sort); if (q.limit) c = c.limit(q.limit); if (hint) c = c.hint(hint);
  const ex = await c.explain('executionStats'), st = ex.executionStats;
  const stage = JSON.stringify(ex.queryPlanner.winningPlan).match(/"stage":"(IXSCAN|COLLSCAN)"/)?.[1];
  console.log(`${name} | ${label} | ${stage} | docs examined ${st.totalDocsExamined} | returned ${st.nReturned} | ${st.executionTimeMillis} ms`);
}
process.exit();
