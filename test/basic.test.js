import test from 'node:test';
import assert from 'node:assert';
import { Actions, mockInterpret } from '../src/actions.js';
import { Invoice } from '../src/models.js';
test('invoice sentence becomes a valid action', () => {
  const r = Actions.parse(mockInterpret('Send an invoice of Rs. 5,000 to Mr. Ahmed for the sewing machine.'));
  assert.equal(r[0].amount, 5000);
});
test('unrelated speech is rejected', () => assert.equal(Actions.safeParse(mockInterpret('Nice weather')).success, false));
test('query without tenant is refused', async () => { await assert.rejects(Invoice.find().exec(), /No tenant/); });
test('LLM output is validated, and unknown actions are rejected', async () => {
  const { interpret } = await import('../src/llm.js');
  process.env.GROQ_API_KEY = 'test';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content:
    JSON.stringify({ actions: [{ type: 'delete_everything' }, { type: 'record_payment', customer: 'Ahmed', amount: 2000 }], question: null }) } }] }) });
  const r = await interpret('x');
  assert.equal(Actions.safeParse(r.actions).success, false); // whole list rejected because of the unknown action
  delete process.env.GROQ_API_KEY;
});
test('new actions: valid ones pass, bad ones are rejected', () => {
  assert.equal(Actions.safeParse([{ type: 'add_stock', item: 'tea', quantity: 50, price: 400 }, { type: 'query', what: 'who_owes' }]).success, true);
  assert.equal(Actions.safeParse([{ type: 'query', what: 'delete_all' }]).success, false);
  assert.equal(Actions.safeParse([{ type: 'add_stock', item: 'tea', quantity: -5 }]).success, false);
  assert.equal(Actions.parse([{ type: 'create_invoice', customer: 'A', amount: 5 }])[0].item, 'General');
});
test('audio check: only WebM-looking files pass', async () => {
  const { validAudio, LANGS } = await import('../src/stt.js');
  const good = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200)]);
  assert.equal(validAudio(good), true);
  assert.equal(validAudio(Buffer.alloc(200)), false);
  assert.equal(LANGS.length >= 5, true);
});
test('Gurmukhi transcripts are converted to Urdu script; the original is kept for the interpreter', async () => {
  process.env.GROQ_API_KEY = 'test';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'احمد نوں پنج سو' } }] }) });
  const { toShahmukhi } = await import('../src/llm.js');
  assert.equal(await toShahmukhi('ਅਹਿਮਦ ਨੂੰ ਪੰਜ ਸੌ'), 'احمد نوں پنج سو');
  delete process.env.GROQ_API_KEY;
});
test('dashboard cache falls back to the database when Redis is down', async () => {
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  const { dashboard, closeCache } = await import('../src/cache.js');
  const r = await dashboard('t1', async () => ({ salesToday: 5 }));
  assert.equal(r.salesToday, 5);
  assert.match(r.cache, /bypass/);
  closeCache();
});
