import { z } from 'zod';
const name = z.string().min(1).max(60);
const amount = z.number().positive().max(10_000_000);
export const Action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create_customer'), name, phone: z.string().regex(/^03\d{9}$/) }),
  z.strictObject({ type: z.literal('create_invoice'), customer: name, amount, item: z.string().min(1).max(100).default('General') }),
  z.strictObject({ type: z.literal('record_payment'), customer: name, amount }),
  z.strictObject({ type: z.literal('add_stock'), item: name, quantity: z.number().int().positive().max(100000), price: amount.optional() }),
  z.strictObject({ type: z.literal('send_reminder'), customer: name }),
  z.strictObject({ type: z.literal('apply_discount'), customer: name, amount }),
  z.strictObject({ type: z.literal('query'), what: z.enum(['sales_today', 'who_owes', 'best_customer']) }),
]);
export const Actions = z.array(Action).min(1).max(5);
// MOCK stand-in for the AI stage: simple English patterns only.
export function mockInterpret(text) {
  const num = s => Number(s.replaceAll(',', ''));
  const t = text.replace(/\b(Mr|Mrs|Ms)\.\s*/g, '').replace(/Rs\.?\s*/g, '');
  return t.split(/\s+and then\s+|;/).map(p => {
    let m;
    if ((m = p.match(/add (?:a )?(?:new )?customer,? (\w+),? phone(?: number)? ([\d-]+)/i)))
      return { type: 'create_customer', name: m[1], phone: m[2].replaceAll('-', '') };
    if ((m = p.match(/invoice of ([\d,]+) to (\w+) for (?:the )?([^.]+)/i)))
      return { type: 'create_invoice', amount: num(m[1]), customer: m[2], item: m[3].trim() };
    if ((m = p.match(/(\w+) has paid ([\d,]+)/i)))
      return { type: 'record_payment', customer: m[1], amount: num(m[2]) };
    if ((m = p.match(/^(?:add|stock) ([\d,]+) (.+?) at ([\d,]+)(?: each)?\.?$/i)))
      return { type: 'add_stock', quantity: num(m[1]), item: m[2].trim(), price: num(m[3]) };
    if ((m = p.match(/^remind (\w+)\b/i))) return { type: 'send_reminder', customer: m[1] };
    if ((m = p.match(/give (\w+) ([\d,]+) off/i))) return { type: 'apply_discount', customer: m[1], amount: num(m[2]) };
    if (/how much did i sell today|sales today/i.test(p)) return { type: 'query', what: 'sales_today' };
    if (/who (?:still )?owes me money|who owes/i.test(p)) return { type: 'query', what: 'who_owes' };
    if (/best customer/i.test(p)) return { type: 'query', what: 'best_customer' };
    return { type: 'unsupported' };
  });
}
