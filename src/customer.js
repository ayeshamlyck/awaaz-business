// Customer role: sees ONLY records that carry their own verified phone number, across the businesses that added them.
import { Router } from 'express';
import mongoose from 'mongoose';
import { Invoice, Payment, Notification, Business } from './models.js';
import { runAsTenant } from './tenant.js';
export const customer = Router();
customer.get('/me', async (req, res) => {
  // The only cross-tenant lookup in the app: raw query filtered by the phone inside the verified token.
  const records = await mongoose.connection.collection('customers').find({ phone: req.user.phone }).toArray();
  const out = { invoices: [], payments: [], notifications: [] };
  for (const r of records) {
    const biz = (await Business.findOne({ tenantId: r.tenantId }))?.name || 'Business ' + String(r.tenantId).slice(-4);
    await runAsTenant(String(r.tenantId), async () => {
      const inv = await Invoice.find({ customerId: r._id }).sort({ number: -1 }).limit(50);
      const pay = await Payment.find({ customerId: r._id }).sort({ createdAt: -1 }).limit(50);
      const not = await Notification.find({ customerId: r._id }).sort({ createdAt: -1 }).limit(50);
      out.invoices.push(...inv.map(i => ({ biz, number: i.number, total: i.total, paid: i.paid, status: i.status })));
      out.payments.push(...pay.map(p => ({ biz, amount: p.amount, at: p.createdAt })));
      out.notifications.push(...not.map(n => ({ biz, message: n.message, at: n.createdAt })));
    });
  }
  res.json(out);
});
