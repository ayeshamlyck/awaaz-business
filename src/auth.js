import { Router } from 'express';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { rateLimit } from 'express-rate-limit';
import { User, Otp } from './models.js';
import { runAsTenant } from './tenant.js';
import { phoneOK, objectIdOK, limit } from './security.js';

const hash = v => createHmac('sha256', process.env.ACCESS_SECRET).update(v).digest('hex');
const defaultSender = (phone, code) => {
  if (process.env.NODE_ENV !== 'production') console.log(`OTP for ****${phone.slice(-4)}: ${code}`);
  else throw new Error('No production OTP delivery provider configured');
};
const tokens = u => {
  const claims = { sub: String(u._id), role: u.role, phone: u.phone, ...(u.tenantId ? { tenantId: String(u.tenantId) } : {}) };
  return {
    access: jwt.sign({ ...claims, kind: 'access' }, process.env.ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' }),
    refresh: jwt.sign({ ...claims, kind: 'refresh' }, process.env.REFRESH_SECRET, { algorithm: 'HS256', expiresIn: '7d' }),
  };
};
function sameHash(a, b) {
  if (typeof a !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export function createAuth({ sendOtp = defaultSender } = {}) {
  const auth = Router();
  auth.use(limit(40, 10 * 60_000));
  const byPhone = rateLimit({
    windowMs: 10 * 60_000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false,
    skip: req => !phoneOK(req.body?.phone),
    keyGenerator: req => hash(req.body.phone),
    handler: (req, res) => res.status(429).json({ error: 'Please wait before requesting another code.' }),
  });
  auth.post('/otp', byPhone, async (req, res) => {
    const phone = req.body?.phone;
    if (!phoneOK(phone)) return res.status(400).json({ error: 'Bad phone' });
    const code = String(randomInt(100000, 1000000));
    await Otp.updateOne({ phone }, { hash: hash(phone + code), attempts: 0, expiresAt: new Date(Date.now() + 5 * 60_000) }, { upsert: true });
    await sendOtp(phone, code);
    res.json({ sent: true });
  });
  auth.post('/verify', async (req, res) => {
    const { phone, code } = req.body ?? {};
    if (!phoneOK(phone) || typeof code !== 'string' || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Bad phone or code' });
    const otp = await Otp.findOneAndUpdate({ phone, attempts: { $lt: 5 }, expiresAt: { $gt: new Date() } }, { $inc: { attempts: 1 } });
    if (!otp || !sameHash(otp.hash, hash(phone + code))) return res.status(401).json({ error: 'Wrong or expired code' });
    // Only one concurrent request can consume this OTP; an OTP replaced in the meantime is not consumed.
    const deleted = await Otp.deleteOne({ _id: otp._id, hash: otp.hash, expiresAt: { $gt: new Date() } });
    if (!deleted.deletedCount) return res.status(401).json({ error: 'Wrong or expired code' });
    let user = await User.findOne({ phone });
    if (!user) {
      const isCustomer = await mongoose.connection.collection('customers').countDocuments({ phone }) > 0;
      try { user = await User.create(isCustomer ? { phone, role: 'customer' } : { phone, role: 'owner', tenantId: new mongoose.Types.ObjectId() }); }
      catch (e) { if (e.code !== 11000) throw e; user = await User.findOne({ phone }); }
    }
    res.json({ ...tokens(user), role: user.role });
  });
  auth.post('/refresh', async (req, res) => {
    try {
      const c = jwt.verify(String(req.body?.refresh), process.env.REFRESH_SECRET, { algorithms: ['HS256'] });
      if (c.kind !== 'refresh' || !objectIdOK(c.sub)) throw new Error('invalid token');
      const u = await User.findById(c.sub);
      if (!u) throw new Error('gone');
      res.json({ access: tokens(u).access });
    } catch { res.status(401).json({ error: 'Login required' }); }
  });
  return auth;
}
export function verifyAccess(token) {
  const u = jwt.verify(token, process.env.ACCESS_SECRET, { algorithms: ['HS256'] });
  if (u.kind !== 'access' || !objectIdOK(u.sub) || !phoneOK(u.phone) ||
      !['owner', 'customer'].includes(u.role) || (u.role === 'owner' && !objectIdOK(u.tenantId))) throw new Error('Invalid token');
  return u;
}
export const requireRole = role => (req, res, next) => {
  let user;
  try {
    const match = req.headers.authorization?.match(/^Bearer (\S+)$/i);
    user = verifyAccess(match?.[1]);
  } catch { return res.status(401).json({ error: 'Login required' }); }
  if (user.role !== role) return res.status(403).json({ error: 'Forbidden' });
  req.user = user;
  if (role === 'customer') return next();
  runAsTenant(user.tenantId, next);
};
