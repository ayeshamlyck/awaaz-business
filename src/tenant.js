import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
const store = new AsyncLocalStorage();
const valid = id => /^[a-f\d]{24}$/i.test(String(id ?? ''));
export function runAsTenant(tenantId, fn) {
  if (!valid(tenantId)) throw new Error('No tenant context');
  return store.run(String(tenantId), fn);
}
export function currentTenant() {
  const id = store.getStore();
  if (!valid(id)) throw new Error('No tenant context');
  return id;
}
const tenantField = key => key === 'tenantId' || key.startsWith('tenantId.');
function guardUpdate(update) {
  if (Array.isArray(update)) throw new Error('Update pipelines are not allowed on tenant models');
  for (const [key, value] of Object.entries(update || {})) {
    if (tenantField(key)) throw new Error('Tenant field cannot change');
    if (key.startsWith('$') && value && typeof value === 'object') {
      for (const [field, target] of Object.entries(value)) {
        if (tenantField(field) || (key === '$rename' && tenantField(String(target)))) throw new Error('Tenant field cannot change');
      }
    }
  }
}
// Callers never supply a tenant filter: the verified tenant is enforced centrally.
export function tenantPlugin(schema, options = {}) {
  schema.add({ tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true, ...(options.unique ? { unique: true } : {}) } });
  schema.pre(['find','findOne','findOneAndUpdate','findOneAndDelete','updateOne','updateMany',
    'deleteOne','deleteMany','countDocuments','distinct'], function () {
    const id = currentTenant();
    guardUpdate(this.getUpdate?.());
    this.where({ tenantId: id });
  });
  schema.pre(['estimatedDocumentCount','replaceOne','findOneAndReplace','insertMany','bulkWrite'], function () {
    currentTenant();
    throw new Error('Operation not permitted on tenant models');
  });
  schema.pre('aggregate', function () {
    const id = new mongoose.Types.ObjectId(currentTenant());
    if (this.pipeline().some(s => ['$lookup','$unionWith','$out','$merge','$graphLookup'].some(k => k in s))) throw new Error('Cross-collection aggregation is not permitted');
    this.pipeline().unshift({ $match: { tenantId: id } });
  });
  function enforceDocument() {
    const id = currentTenant();
    if (this.tenantId && String(this.tenantId) !== id) throw new Error('Tenant mismatch');
    this.tenantId = id;
  }
  schema.pre('validate', enforceDocument);
  schema.pre('save', enforceDocument);
}
