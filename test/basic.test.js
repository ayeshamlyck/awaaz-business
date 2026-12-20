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
