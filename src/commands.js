import express, { Router } from 'express';
import { transcribe, LANGS } from './stt.js';
import { interpret } from './llm.js';
import { Actions, mockInterpret } from './actions.js';
import { Command, Customer, Invoice, Counter, Product, Notification, Payment } from './models.js';
import { currentTenant } from './tenant.js';
import { emit } from './realtime.js';
export const commands = Router();
// transcript = what the owner said (own language); english = translation that we interpret
const live = (status, id) => emit(`tenant:${currentTenant()}`, 'command', { status, id });
// Finds a customer name that matches 2+ customers and has not been resolved yet
async function ambiguous(actions) {
  for (const a of actions) {
    if (!a.customer || a.customerId) continue;
    const list = await Customer.find({ name: a.customer }).collation({ locale: 'en', strength: 2 }).limit(5);
    if (list.length > 1) return { name: a.customer, options: list.map(c => ({ id: String(c._id), name: c.name, phone: c.phone })) };
  }
  return null;
}
async function createCommand(english, res, transcript = english) {
  live('understanding');
  const r = await interpret(english);
  if (r.question) return res.status(422).json({ error: r.question, heard: transcript, source: r.source }); // ask for the missing detail
  const parsed = Actions.safeParse(r.actions); // strict schema: unknown actions can never pass
  if (!parsed.success) {
    console.log(JSON.stringify({ event: 'unsupported_or_unclear_request', source: r.source })); // logged, never guessed
    return res.status(422).json({ error: r.actions.length ? 'I did not understand all the details. Please repeat.' : 'I cannot do this yet.', heard: transcript, source: r.source });
  }
  const choose = await ambiguous(parsed.data);
  const cmd = await Command.create({ transcript, actions: parsed.data, status: choose ? 'needs_choice' : 'pending', expiresAt: new Date(Date.now() + 2 * 60_000) });
  live('ready', cmd.id);
  res.json({ id: cmd.id, transcript, english, actions: parsed.data, source: r.source, choose });
}
// The owner picks which customer was meant (two customers with the same name)
commands.post('/:id/choose', async (req, res) => {
  const cid = String(req.body?.customerId);
  if (!/^[a-f0-9]{24}$/.test(cid)) return res.status(400).json({ error: 'Bad choice' });
  const cmd = await Command.findOne({ _id: req.params.id, status: 'needs_choice', expiresAt: { $gt: new Date() } });
  const picked = cmd && await Customer.findOne({ _id: cid });
  if (!picked) return res.status(409).json({ error: 'Expired or invalid choice' });
  cmd.actions = cmd.actions.map(a => a.customer && !a.customerId && a.customer.toLowerCase() === picked.name.toLowerCase() ? { ...a, customerId: cid } : a);
  const choose = await ambiguous(cmd.actions);
  cmd.status = choose ? 'needs_choice' : 'pending';
  cmd.markModified('actions'); await cmd.save();
  res.json({ id: cmd.id, transcript: cmd.transcript, actions: cmd.actions, choose });
});
commands.post('/text', (req, res) => createCommand(String(req.body?.text ?? '').slice(0, 500), res));
// Audio: max 1 MB, must look like WebM, language must be supported.
commands.post('/audio', express.raw({ type: 'audio/*', limit: '1mb' }), async (req, res) => {
  const ok = Buffer.isBuffer(req.body) && req.body.length > 100 && req.body.readUInt32BE(0) === 0x1a45dfa3;
  if (!ok) return res.status(400).json({ error: 'Audio not valid. Please try again.' });
  const lang = String(req.query.lang);
  if (!LANGS.includes(lang)) return res.status(400).json({ error: 'Language not supported' });
  let r;
  try { r = await transcribe(req.body, lang); }
  catch (e) { console.error('STT failed:', e.message); return res.status(502).json({ error: 'Speech service failed. Please try again.' }); }
  if (!r.transcript || r.confidence < 0.25) return res.status(422).json({ error: 'I could not hear you clearly. Please repeat.' });
  createCommand(r.english, res, r.transcript);
});
async function findCustomer(name, id) {
  if (id) { const c = await Customer.findOne({ _id: id }); if (c) return c; throw new Error('Customer not found'); }
  const list = await Customer.find({ name }).collation({ locale: 'en', strength: 2 });
  if (list.length !== 1) throw new Error(list.length ? `Which ${name}?` : `Add customer ${name} first`);
  return list[0];
}
// Read-only answers from this business's own data (tenant filter is added automatically)
async function report(what) {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const month = new Date(day); month.setDate(1);
  if (what === 'sales_today') {
    const [r] = await Invoice.aggregate([{ $match: { createdAt: { $gte: day } } }, { $group: { _id: null, t: { $sum: '$total' } } }]);
    return `Sales today: Rs. ${r?.t ?? 0}`;
  }
  const owes = what === 'who_owes';
  const rows = await Invoice.aggregate([{ $match: owes ? { status: { $ne: 'paid' } } : { createdAt: { $gte: month } } },
    { $group: { _id: '$customerId', t: { $sum: owes ? { $subtract: ['$total', '$paid'] } : '$total' } } }, { $sort: { t: -1 } }, { $limit: 5 }]);
  if (!rows.length) return owes ? 'Nobody owes you money' : 'No sales this month';
  const names = new Map((await Customer.find({ _id: { $in: rows.map(r => r._id) } })).map(c => [String(c._id), c.name]));
  return (owes ? 'Owes you: ' : 'Best customers: ') + rows.map(r => `${names.get(String(r._id)) ?? '?'} Rs. ${r.t}`).join(' | ');
}
async function notify(c, kind, message, amount) { // saved for the customer, and pushed live to their room
  await Notification.create({ customerId: c._id, kind, message, amount });
  emit(`customer:${c.phone}`, 'notification', { kind, message, amount });
}
async function execute(a) {
  if (a.type === 'create_customer') { await Customer.create({ name: a.name, phone: a.phone }); return `Added ${a.name}`; }
  if (a.type === 'add_stock') {
    const p = await Product.findOneAndUpdate({ name: a.item }, { $inc: { quantity: a.quantity }, ...(a.price ? { $set: { price: a.price } } : {}) },
      { upsert: true, returnDocument: 'after', collation: { locale: 'en', strength: 2 } });
    return `${p.name}: ${p.quantity} in stock` + (p.price ? ` at Rs. ${p.price}` : '');
  }
  if (a.type === 'query') return report(a.what);
  const c = await findCustomer(a.customer, a.customerId);
  if (a.type === 'send_reminder') {
    const open = await Invoice.find({ customerId: c._id, status: { $ne: 'paid' } });
    const due = open.reduce((n, i) => n + i.total - i.paid, 0);
    if (!due) throw new Error(`${c.name} owes nothing`);
    await notify(c, 'reminder', `Reminder: Rs. ${due} is pending`, due);
    return `Reminder sent to ${c.name} (Rs. ${due})`;
  }
  if (a.type === 'apply_discount') {
    const inv = await Invoice.findOne({ customerId: c._id, status: { $ne: 'paid' } }).sort({ number: -1 });
    if (!inv) throw new Error(`${c.name} has no unpaid invoice`);
    if (inv.total - a.amount < inv.paid) throw new Error('Discount is too big');
    inv.total -= a.amount; inv.discount += a.amount;
    inv.status = inv.paid === inv.total ? 'paid' : inv.paid > 0 ? 'partly_paid' : 'unpaid';
    await inv.save();
    return `Rs. ${a.amount} off invoice #${inv.number}`;
  }
  if (a.type === 'create_invoice') {
    const n = await Counter.findOneAndUpdate({ key: 'invoice' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
    await Invoice.create({ number: n.value, customerId: c._id, items: [{ name: a.item, amount: a.amount }], total: a.amount });
    await notify(c, 'invoice', `New invoice #${n.value}: Rs. ${a.amount}`, a.amount);
    return `Invoice #${n.value} created`;
  }
  const open = await Invoice.find({ customerId: c._id, status: { $ne: 'paid' } }).sort({ number: 1 });
  if (a.amount > open.reduce((s, i) => s + i.total - i.paid, 0)) throw new Error('Payment is more than the amount due');
  let left = a.amount;
  for (const inv of open) {
    const use = Math.min(left, inv.total - inv.paid);
    if (!use) break;
    inv.paid += use; left -= use;
    inv.status = inv.paid === inv.total ? 'paid' : 'partly_paid';
    await inv.save();
    await Payment.create({ customerId: c._id, invoiceId: inv._id, amount: use });
  }
  await notify(c, 'payment', `Payment of Rs. ${a.amount} received`, a.amount);
  return 'Payment recorded';
}
commands.post(['/:id/confirm', '/:id/cancel'], handle);
async function handle(req, res) {
  const confirm = req.path.endsWith('/confirm');
  // Atomic claim: a command can only run once, and not after it expires
  const cmd = await Command.findOneAndUpdate({ _id: req.params.id, status: 'pending', expiresAt: { $gt: new Date() } },
    { status: confirm ? 'running' : 'cancelled' });
  if (!cmd) return res.status(409).json({ error: 'Expired or already handled' });
  if (!confirm) return res.json({ cancelled: true });
  const results = [];
  let status = 'done';
  for (const a of cmd.actions) {
    try { results.push(await execute(a)); }
    catch (e) { results.push(e.message); status = 'failed'; break; }
  }
  await Command.updateOne({ _id: cmd._id }, { status });
  live(status, cmd.id);
  res.json({ status, results });
}
commands.get('/invoices', async (req, res) => res.json(await Invoice.find().sort({ number: -1 }).limit(50)));
