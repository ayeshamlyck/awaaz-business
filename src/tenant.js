import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
const store = new AsyncLocalStorage();
export const runAsTenant = (tenantId, fn) => store.run(String(tenantId), fn);
export function currentTenant() {
  const id = store.getStore();
  if (!id) throw new Error('No tenant context'); // fail closed
  return id;
}
// The one place where isolation is enforced. Do not use bulkWrite (not covered).
export function tenantPlugin(schema) {
  schema.add({ tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true } });
  schema.pre(['find','findOne','findOneAndUpdate','findOneAndDelete','updateOne','updateMany',
    'deleteOne','deleteMany','countDocuments'], function () { this.where({ tenantId: currentTenant() }); });
  schema.pre('aggregate', function () {
    this.pipeline().unshift({ $match: { tenantId: new mongoose.Types.ObjectId(currentTenant()) } });
  });
  schema.pre('validate', function () {
    const id = currentTenant();
    if (this.tenantId && String(this.tenantId) !== id) throw new Error('Tenant mismatch');
    this.tenantId = id;
  });
}
