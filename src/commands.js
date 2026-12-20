import express, { Router } from 'express';
import { transcribe, LANGS } from './stt.js';
import { interpret } from './llm.js';
import { Actions, mockInterpret } from './actions.js';
import { Command, Customer, Invoice, Counter } from './models.js';
export const commands = Router();
// transcript = what the owner said (own language); english = translation that we interpret
async function createCommand(english, res, transcript = english) {
  const r = await interpret(english);
  if (r.question) return res.status(422).json({ error: r.question, heard: transcript, source: r.source }); // ask for the missing detail
  const parsed = Actions.safeParse(r.actions); // strict schema: unknown actions can never pass
  if (!parsed.success) {
    console.log(JSON.stringify({ event: 'unsupported_or_unclear_request', source: r.source })); // logged, never guessed
    return res.status(422).json({ error: r.actions.length ? 'I did not understand all the details. Please repeat.' : 'I cannot do this yet.', heard: transcript, source: r.source });
  }
  const cmd = await Command.create({ transcript, actions: parsed.data, status: 'pending', expiresAt: new Date(Date.now() + 2 * 60_000) });
  res.json({ id: cmd.id, transcript, english, actions: parsed.data, source: r.source });
}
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
async function findCustomer(name) {
  const list = await Customer.find({ name }).collation({ locale: 'en', strength: 2 });
  if (list.length !== 1) throw new Error(list.length ? `Which ${name}?` : `Add customer ${name} first`);
  return list[0];
}
async function execute(a) {
  if (a.type === 'create_customer') { await Customer.create({ name: a.name, phone: a.phone }); return `Added ${a.name}`; }
  const c = await findCustomer(a.customer);
  if (a.type === 'create_invoice') {
    const n = await Counter.findOneAndUpdate({ key: 'invoice' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
    await Invoice.create({ number: n.value, customerId: c._id, items: [{ name: a.item, amount: a.amount }], total: a.amount });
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
  }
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
  res.json({ status, results });
}
commands.get('/invoices', async (req, res) => res.json(await Invoice.find().sort({ number: -1 }).limit(50)));
