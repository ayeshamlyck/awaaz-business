import express, { Router } from 'express';
import { LANGS } from './stt.js';
import { interpret } from './llm.js';
import mongoose from 'mongoose';
import path from 'node:path';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { publish } from './kafka.js';
import { dashboard, invalidate } from './cache.js';
import { onDomainEvent } from './notify.js';
import { Actions, mockInterpret } from './actions.js';
import { Command, Customer, Invoice, Counter, Product, Notification, Payment } from './models.js';
import { currentTenant } from './tenant.js';
import { objectIdOK, limit } from './security.js';
import { AUDIO_DIR } from './audio-retention.js';
import { emit } from './realtime.js';
export const commands = Router();
commands.param('id', (req, res, next, id) => objectIdOK(id) ? next() : res.status(400).json({ error: 'Invalid command id' }));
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
async function persistCommand(fields, id) {
  if (!id) return Command.create(fields);
  // The event ID's command record is stable if Kafka delivers the same request again.
  return Command.findOneAndUpdate({ _id: id }, { $setOnInsert: fields }, { upsert: true, returnDocument: 'after' });
}
export async function rejectCommand({ id, transcript = '', originalTranscript = transcript, english = '', language, source, translationSource, errorCode, error }) {
  const cmd = await persistCommand({ transcript, originalTranscript, english, language, source, translationSource, errorCode, status: 'rejected' }, id);
  return { status: 422, body: { id: cmd.id, error, code: errorCode, heard: transcript, source } };
}
export async function buildCommand(english, transcript, lang, _id, speech = {}) {
  live('understanding');
  const r = await interpret(english, lang, { mock: speech.translationSource === 'mock' });
  const rejected = (code, error) => rejectCommand({ id: _id, transcript, originalTranscript: speech.originalTranscript, english, language: lang, source: r.source, translationSource: speech.translationSource, errorCode: code, error });
  if (r.question) return rejected(r.question.startsWith('The AI service') ? 'ai_unavailable' : 'clarification', r.question);
  const parsed = Actions.safeParse(r.actions); // strict schema: unknown actions can never pass
  if (!parsed.success) {
    console.log(JSON.stringify({ event: 'unsupported_or_unclear_request', source: r.source })); // logged, never guessed
    return rejected(r.actions.length ? 'unclear' : 'unsupported', r.actions.length ? 'I did not understand all the details. Please repeat.' : 'I cannot do this yet.');
  }
  // Ask for a missing customer before confirmation; allow a new customer created earlier in the same command.
  const newlyAdded = new Set();
  for (const a of parsed.data) {
    if (a.type === 'create_customer') newlyAdded.add(a.name.toLowerCase());
    if (a.customer && !newlyAdded.has(a.customer.toLowerCase()) &&
        !(await Customer.findOne({ name: a.customer }).collation({ locale: 'en', strength: 2 })))
      return rejected('unknown_customer', 'Customer not found. Please add the customer first.');
  }
  const choose = await ambiguous(parsed.data);
  const cmd = await persistCommand({ transcript, originalTranscript: speech.originalTranscript || transcript, english, language: lang, source: r.source, translationSource: speech.translationSource, actions: parsed.data, status: choose ? 'needs_choice' : 'pending', expiresAt: new Date(Date.now() + 2 * 60_000) }, _id);
  live('ready', cmd.id);
  return { status: 200, body: { id: cmd.id, transcript, english, actions: parsed.data, source: r.source, choose } };
}
async function createCommand(english, res, transcript = english, lang) {
  const { status, body } = await buildCommand(english, transcript, lang);
  res.status(status).json(body);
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
  res.json({ id: cmd.id, transcript: cmd.transcript, actions: cmd.actions, source: cmd.source, choose });
});
commands.post('/text', (req, res) => {
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim() || text.length > 500) return res.status(400).json({ error: 'Invalid command text' });
  return createCommand(text.trim(), res);
});
// Audio: max 1 MB, must look like WebM. The API stores it briefly and publishes an event; the pipeline worker does the AI stages.
commands.post('/audio', limit(15), express.raw({ type: 'audio/*', limit: '1mb' }), async (req, res) => {
  const ok = Buffer.isBuffer(req.body) && req.body.length > 100 && req.body.readUInt32BE(0) === 0x1a45dfa3;
  if (!ok) return res.status(400).json({ error: 'Audio not valid. Please try again.' });
  const lang = String(req.query.lang);
  if (!LANGS.includes(lang)) return res.status(400).json({ error: 'Language not supported' });
  const commandId = new mongoose.Types.ObjectId().toString();
  const file = path.join(AUDIO_DIR, commandId + '.webm');
  try {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 }); await writeFile(file, req.body, { mode: 0o600, flag: 'wx' });
    await publish('voice.command.received', currentTenant(), 'voice.command.received', { commandId, file, lang }, req.id);
  } catch { // only voice fails when Kafka is down
    await rm(file, { force: true });
    return res.status(503).json({ error: 'Voice is temporarily unavailable. You can still use the other features.' });
  }
  res.status(202).json({ id: commandId });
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
function notify(out, c, kind, message, amount) { out.push({ customerId: String(c._id), phone: c.phone, kind, message, amount }); } // delivered later by the notifier
async function execute(a, out = []) {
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
    notify(out, c, 'reminder', `Reminder: Rs. ${due} is pending`, due);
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
    notify(out, c, 'invoice', `New invoice #${n.value}: Rs. ${a.amount}`, a.amount);
    return `Invoice #${n.value} created`;
  }
  if (a.type !== 'record_payment') throw new Error('Unsupported action');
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
  notify(out, c, 'payment', `Payment of Rs. ${a.amount} received`, a.amount);
  return 'Payment recorded';
}
commands.post(['/:id/confirm', '/:id/cancel'], handle);
const EVT = { create_customer: 'customer.created', create_invoice: 'invoice.created', record_payment: 'payment.recorded', add_stock: 'stock.updated', send_reminder: 'reminder.sent', apply_discount: 'discount.applied' };
async function runCommand(id) { // idempotent: only a command in status "running" can be executed, and only once
  const cmd = await Command.findOneAndUpdate({ _id: id, status: 'running' }, { status: 'executing' });
  if (!cmd) return null;
  const results = [], events = []; let status = 'done';
  for (const a of cmd.actions) {
    const note = [];
    try { const text = await execute(a, note); results.push(text); if (EVT[a.type]) events.push({ type: EVT[a.type], payload: { text, notice: note[0] || null } }); }
    catch (e) { results.push(e.message); status = 'failed'; break; }
  }
  await Command.updateOne({ _id: cmd._id }, { status, results });
  return { status, results, events };
}
export async function finishCommand(id, tenantId, requestId, viaKafka) {
  const out = await runCommand(id);
  if (!out) return { status: 'done', results: [] };
  for (const ev of out.events) {
    try { if (!viaKafka) throw new Error('inline'); await publish('domain.events', tenantId, ev.type, ev.payload, requestId); }
    catch { await onDomainEvent(tenantId, ev.payload); } // Kafka down: deliver directly
  }
  await invalidate(tenantId);
  live(out.status, id);
  emit(`tenant:${tenantId}`, 'executed', { id, status: out.status, results: out.results });
  return out;
}
async function handle(req, res) {
  const confirm = req.path.endsWith('/confirm');
  // Atomic claim: a command can only run once, and not after it expires
  const cmd = await Command.findOneAndUpdate({ _id: req.params.id, status: confirm ? 'pending' : { $in: ['pending', 'needs_choice'] }, expiresAt: { $gt: new Date() } }, { status: confirm ? 'running' : 'cancelled' });
  if (!cmd) return res.status(409).json({ error: 'Expired or already handled' });
  if (!confirm) return res.json({ cancelled: true });
  const tenantId = currentTenant();
  try { await publish('command.confirmed', tenantId, 'command.confirmed', { commandId: cmd.id }, req.id); return res.status(202).json({ status: 'running', id: cmd.id }); }
  catch { /* Kafka is down: run it directly so the rest of the app keeps working */ }
  const out = await finishCommand(cmd.id, tenantId, req.id, false);
  res.json({ status: out.status, results: out.results });
}
// Owner-only history: tenant middleware scopes the query and there is no raw audio.
commands.get('/history', async (req, res) => {
  const rows = await Command.find().sort({ createdAt: -1 }).limit(30).select('transcript status createdAt expiresAt errorCode').lean();
  res.json(rows.map(c => ({ id: String(c._id), transcript: c.transcript || '', status: ['pending','needs_choice'].includes(c.status) && c.expiresAt && c.expiresAt < new Date() ? 'expired' : c.status, at: c.createdAt, errorCode: c.errorCode })));
});
// One query for invoices + one for all their customer names (no N+1)
commands.get('/invoices', async (req, res) => {
  const inv = await Invoice.find().sort({ number: -1 }).limit(50).lean();
  const names = new Map((await Customer.find({ _id: { $in: inv.map(i => i.customerId) } }).lean()).map(c => [String(c._id), c.name]));
  res.json(inv.map(i => ({ ...i, customer: names.get(String(i.customerId)) ?? '?' })));
});
commands.get('/summary', async (req, res) => res.json(await dashboard(currentTenant(), async () => {
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const [s] = await Invoice.aggregate([{ $match: { createdAt: { $gte: day } } }, { $group: { _id: null, t: { $sum: '$total' } } }]);
  const [d] = await Invoice.aggregate([{ $match: { status: { $ne: 'paid' } } }, { $group: { _id: null, t: { $sum: { $subtract: ['$total', '$paid'] } } } }]);
  return { salesToday: s?.t ?? 0, pendingDues: d?.t ?? 0 };
})));
