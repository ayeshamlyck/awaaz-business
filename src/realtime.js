import { Server } from 'socket.io';
import { verifyAccess } from './auth.js';
import { corsOrigin } from './security.js';
let io;
export function initRealtime(httpServer) {
  io = new Server(httpServer, { serveClient: false, cors: { origin: corsOrigin } });
  io.use((socket, next) => {
    try { socket.data.user = verifyAccess(socket.handshake.auth?.token); next(); }
    catch { next(new Error('Login required')); }
  });
  io.on('connection', s => { const u = s.data.user; s.join(u.role === 'customer' ? `customer:${u.phone}` : `tenant:${u.tenantId}`); });
}
export const emit = (room, event, data) => io?.to(room).emit(event, data);
