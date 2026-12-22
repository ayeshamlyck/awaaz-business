// Runs when a domain event arrives: clears the dashboard cache and delivers the customer's notification (simulated in-app).
import { Notification } from './models.js';
import { emit } from './realtime.js';
import { invalidate } from './cache.js';
export async function onDomainEvent(tenantId, payload) {
  await invalidate(tenantId);
  const n = payload.notice;
  if (!n) return;
  await Notification.create({ customerId: n.customerId, kind: n.kind, message: n.message, amount: n.amount });
  emit(`customer:${n.phone}`, 'notification', { kind: n.kind, message: n.message, amount: n.amount });
}
