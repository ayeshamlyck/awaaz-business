// Socket.IO: rooms are chosen from the VERIFIED token, never from anything the client sends.
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
let io;
export function initRealtime(httpServer) {
  io = new Server(httpServer, { cors: { origin: process.env.CORS_ORIGIN } });
  io.use((socket, next) => {
    try { socket.data.user = jwt.verify(socket.handshake.auth?.token, process.env.ACCESS_SECRET); next(); }
    catch { next(new Error('Login required')); }
  });
  io.on('connection', s => { const u = s.data.user; s.join(u.role === 'customer' ? `customer:${u.phone}` : `tenant:${u.tenantId}`); });
}
export const emit = (room, event, data) => io?.to(room).emit(event, data);
