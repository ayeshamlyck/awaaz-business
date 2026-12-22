import { Router } from 'express';
import { createHmac, randomInt } from 'node:crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import rateLimit from 'express-rate-limit';
import { User, Otp } from './models.js';
import { runAsTenant } from './tenant.js';
const hash = v => createHmac('sha256', process.env.ACCESS_SECRET).update(v).digest('hex');
const validPhone = p => /^03\d{9}$/.test(p ?? '');
const sender = { send: (phone, code) => console.log(`OTP for ****${phone.slice(-4)}: ${code}`) }; // swap for SMS later
const tokens = u => {
  const claims = { sub: String(u._id), role: u.role, phone: u.phone, ...(u.tenantId ? { tenantId: String(u.tenantId) } : {}) };
  return { access: jwt.sign(claims, process.env.ACCESS_SECRET, { expiresIn: '15m' }),
    refresh: jwt.sign(claims, process.env.REFRESH_SECRET, { expiresIn: '7d' }) };
};
export const auth = Router();
auth.use(rateLimit({ windowMs: 10 * 60_000, limit: 20 }));
auth.post('/otp', async (req, res) => {
  const phone = String(req.body?.phone);
  if (!validPhone(phone)) return res.status(400).json({ error: 'Bad phone' });
  const code = String(randomInt(100000, 1000000));
  await Otp.updateOne({ phone }, { hash: hash(phone + code), attempts: 0, expiresAt: new Date(Date.now() + 5 * 60_000) }, { upsert: true });
  sender.send(phone, code);
  res.json({ sent: true });
});
auth.post('/verify', async (req, res) => {
  const phone = String(req.body?.phone), code = String(req.body?.code);
  const otp = await Otp.findOneAndUpdate({ phone, attempts: { $lt: 5 }, expiresAt: { $gt: new Date() } }, { $inc: { attempts: 1 } });
  if (!otp || otp.hash !== hash(phone + code)) return res.status(401).json({ error: 'Wrong or expired code' });
  await otp.deleteOne();
  let user = await User.findOne({ phone });
  if (!user) { // a number that some business already added as a customer logs in as a customer; any other number starts a new business
    const isCustomer = await mongoose.connection.collection('customers').countDocuments({ phone }) > 0;
    user = await User.create(isCustomer ? { phone, role: 'customer' } : { phone, role: 'owner', tenantId: new mongoose.Types.ObjectId() });
  }
  res.json({ ...tokens(user), role: user.role });
});
auth.post('/refresh', async (req, res) => {
  try {
    const c = jwt.verify(String(req.body?.refresh), process.env.REFRESH_SECRET);
    const u = await User.findById(c.sub);
    if (!u) throw new Error('gone');
    res.json({ access: tokens(u).access });
  } catch { res.status(401).json({ error: 'Login required' }); }
});
// Tenant comes only from the verified token
export const requireRole = role => (req, res, next) => {
  let user;
  try { user = jwt.verify(req.headers.authorization?.split(' ')[1], process.env.ACCESS_SECRET); }
  catch { return res.status(401).json({ error: 'Login required' }); }
  if (user.role !== role) return res.status(403).json({ error: 'Forbidden' });
  req.user = user;
  if (role === 'customer') return next();
  runAsTenant(user.tenantId, next);
};
