import mongoose from 'mongoose';
import { tenantPlugin } from './tenant.js';
const { Schema, model } = mongoose;
const scoped = (name, fields, index, extra = []) => {
  const s = new Schema(fields, { timestamps: true });
  s.plugin(tenantPlugin);
  if (index) s.index({ tenantId: 1, ...index }, { unique: true });
  extra.forEach(i => s.index({ tenantId: 1, ...i })); // query indexes, always led by the tenant
  return model(name, s);
};
// Global (needed before a tenant is known)
export const User = model('User', new Schema({ phone: { type: String, unique: true }, role: String, tenantId: Schema.Types.ObjectId }));
export const Otp = model('Otp', new Schema({ phone: { type: String, unique: true }, hash: String, attempts: Number, expiresAt: Date }));
// Per business
export const Customer = scoped('Customer', { name: String, phone: String }, { phone: 1 });
export const Invoice = scoped('Invoice', { number: Number, customerId: Schema.Types.ObjectId,
  items: [{ name: String, amount: Number }], total: Number, paid: { type: Number, default: 0 }, discount: { type: Number, default: 0 },
  status: { type: String, default: 'unpaid' } }, { number: 1 }, [{ customerId: 1, status: 1 }, { createdAt: -1 }, { status: 1 }]);
export const Counter = scoped('Counter', { key: String, value: Number }, { key: 1 });
export const Command = scoped('Command', { transcript: String, originalTranscript: String, english: String, language: String, source: String, translationSource: String, errorCode: String, actions: [Schema.Types.Mixed], results: [String], status: String, expiresAt: Date }, null, [{ createdAt: -1 }]);
export const Product = scoped('Product', { name: String, quantity: { type: Number, default: 0 }, price: Number }, { name: 1 });
export const Notification = scoped('Notification', { customerId: Schema.Types.ObjectId, kind: String, message: String, amount: Number });
export const Payment = scoped('Payment', { customerId: Schema.Types.ObjectId, invoiceId: Schema.Types.ObjectId, amount: Number });
// One row per business; always read with the tenant id taken from the verified token
const businessSchema = new Schema({ name: String, language: String });
businessSchema.plugin(tenantPlugin, { unique: true });
export const Business = model('Business', businessSchema);
export const AuditLog = scoped('AuditLog', { topic: String, eventId: String, type: String, requestId: String });
// Idempotency record: one row per (consumer group, event id)
export const Processed = model('Processed', new Schema({ group: String, eventId: String }, { timestamps: true }));
Processed.schema.index({ group: 1, eventId: 1 }, { unique: true });
