const $ = id => document.getElementById(id);
let socket, token = null, refreshToken = null, chosenLang = null, pendingId = null, recorder = null;
async function api(path, method = 'GET', body, raw, retried) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body && !raw) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && refreshToken && !retried && !path.startsWith('/auth')) { // access token expired: get a new one
    const rr = await fetch('/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh: refreshToken }) });
    if (rr.ok) { token = (await rr.json()).access; return api(path, method, body, raw, true); }
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d.error || 'Something went wrong') + (d.heard ? ` (heard: "${d.heard}")` : '') + (d.source ? ` [${d.source}]` : ''));
  return d;
}
$('sendCode').onclick = async () => {
  try { await api('/auth/otp', 'POST', { phone: $('phone').value });
    $('code').hidden = $('verify').hidden = false; $('loginMsg').textContent = 'Code printed in the server terminal'; }
  catch (e) { $('loginMsg').textContent = e.message; }
};
const STATUS = { understanding: 'Understanding...', ready: 'Ready to confirm', done: '✅ Done', failed: '⚠️ Failed' };
async function loadCustomer() {
  const d = await api('/customer/me');
  $('myInvoices').replaceChildren(); $('myPayments').replaceChildren(); $('notes').replaceChildren();
  d.invoices.forEach(i => line($('myInvoices'), `#${i.number}  Rs. ${i.total}  (paid ${i.paid})  ${i.status}  · ${i.biz}`));
  d.payments.forEach(p => line($('myPayments'), `💵 Rs. ${p.amount} · ${p.biz}`));
  d.notifications.forEach(n => line($('notes'), `🔔 ${n.message} · ${n.biz}`));
}
$('verify').onclick = async () => {
  try {
    const d = await api('/auth/verify', 'POST', { phone: $('phone').value, code: $('code').value });
    token = d.access; refreshToken = d.refresh; $('login').hidden = true;
    socket = io({ auth: { token } }); // the server decides the room from the token
    if (d.role === 'customer') { $('customer').hidden = false; loadCustomer(); socket.on('notification', loadCustomer); }
    else { socket.on('interpreted', r => arrived('i', r)); socket.on('executed', r => arrived('e', r)); socket.on('command', e => { $('status').textContent = STATUS[e.status] || e.status; }); startOwner(); }
  } catch (e) { $('loginMsg').textContent = e.message; }
};
const waiters = new Map(), early = new Map(); // results that arrive over the live connection
const arrived = (kind, r) => { const k = kind + r.id, w = waiters.get(k); if (w) { waiters.delete(k); w(r); } else early.set(k, r); };
const waitFor = (kind, id) => { const k = kind + id; if (early.has(k)) { const v = early.get(k); early.delete(k); return Promise.resolve(v); }
  return new Promise((res, rej) => { waiters.set(k, res); setTimeout(() => { if (waiters.delete(k)) rej(new Error('Took too long. Please try again.')); }, 120000); }); };
const line = (ul, text) => { const li = document.createElement('li'); li.textContent = text; ul.append(li); };
const describe = a => ({
  create_customer: [`👤 ${a.name}`, `📞 ${a.phone}`],
  create_invoice: [`🧾 Rs. ${a.amount}`, `👤 ${a.customer}`, `📦 ${a.item}`],
  record_payment: [`💵 Rs. ${a.amount}`, `👤 ${a.customer}`],
  add_stock: [`📦 ${a.item}`, `🔢 ${a.quantity}`, ...(a.price ? [`💰 Rs. ${a.price}`] : [])],
  send_reminder: [`🔔 ${a.customer}`],
  apply_discount: [`🏷️ Rs. ${a.amount} off`, `👤 ${a.customer}`],
  query: [`❓ ${{ sales_today: 'Sales today', who_owes: 'Who owes me money', best_customer: 'Best customer this month' }[a.what]}`],
}[a.type]);
function showCard(d) {
  pendingId = d.id; $('transcript').textContent = '🗣️ ' + d.transcript + (d.english && d.english !== d.transcript ? '  →  ' + d.english : '');
  $('summary').replaceChildren(); d.actions.forEach(a => describe(a).forEach(t => line($('summary'), t)));
  $('choices').replaceChildren(); $('confirm').hidden = !!d.choose; $('card').hidden = false;
  if (d.choose) { // two customers with the same name: the owner taps the right one
    $('status').textContent = 'Which ' + d.choose.name + '?';
    d.choose.options.forEach(o => { const b = document.createElement('button'); b.textContent = `👤 ${o.name} 📞 ${o.phone || ''}`;
      b.onclick = async () => { try { showCard(await api(`/commands/${d.id}/choose`, 'POST', { customerId: o.id })); } catch (e) { $('status').textContent = '⚠️ ' + e.message; } };
      $('choices').append(b); });
  } else $('status').textContent = 'Ready to confirm' + (d.source ? ' [' + d.source + ']' : '');
}
async function loadHistory() {
  const s = await api('/commands/summary'); $('today').textContent = `💰 Rs. ${s.salesToday}   ⏳ Rs. ${s.pendingDues}   (cache ${s.cache}, ${s.ms} ms)`;
  const list = await api('/commands/invoices'); $('history').replaceChildren();
  list.forEach(i => line($('history'), `#${i.number}  ${i.customer}  Rs. ${i.total}  ${i.status}`));
}
async function handle(promise) {
  $('card').hidden = true; $('status').textContent = 'Understanding...';
  try { showCard(await promise); } catch (e) { $('status').textContent = '⚠️ ' + e.message; }
}
$('sendTyped').onclick = () => handle(api('/commands/text', 'POST', { text: $('typed').value }));
async function recordAudio(btn, say, onBlob) { // records up to 15 s, tap again to stop
  if (recorder) { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    const timer = setTimeout(() => recorder?.stop(), 15000);
    recorder.onstop = () => { stream.getTracks().forEach(t => t.stop()); clearTimeout(timer); btn.classList.remove('rec'); recorder = null; onBlob(new Blob(chunks, { type: 'audio/webm' })); };
    recorder.start(); btn.classList.add('rec'); say('Listening... tap to stop');
  } catch { say('⚠️ Microphone not allowed'); }
}
$('mic').onclick = () => recordAudio($('mic'), t => { $('status').textContent = t; }, blob => handle((async () => {
  const { id } = await api('/commands/audio?lang=' + $('lang').value, 'POST', blob, true);
  const r = await waitFor('i', id);
  if (r.error) throw new Error(r.error + (r.heard ? ` (heard: "${r.heard}")` : '') + (r.source ? ` [${r.source}]` : ''));
  return r;
})()));
async function startOwner() {
  const b = await api('/business/me');
  if (b.language) { chosenLang = b.language; $('lang').value = b.language; }
  if (!b.language || !b.name) { $('onboard').hidden = false; $('nameStep').hidden = !b.language; return; }
  $('onboard').hidden = true; $('main').hidden = false; loadHistory();
}
document.querySelectorAll('#langs button').forEach(btn => btn.onclick = async () => {
  chosenLang = btn.dataset.l; $('lang').value = chosenLang;
  try { await api('/business/setup', 'POST', { language: chosenLang }); $('nameStep').hidden = false; } catch (e) { $('obMsg').textContent = '⚠️ ' + e.message; }
});
$('nameMic').onclick = () => recordAudio($('nameMic'), t => { $('obMsg').textContent = t; }, async blob => {
  try { const d = await api('/business/name?lang=' + chosenLang, 'POST', blob, true); $('obMsg').textContent = '✅ ' + d.name; startOwner(); }
  catch (e) { $('obMsg').textContent = '⚠️ ' + e.message; }
});
async function decide(kind) {
  try { let d = await api(`/commands/${pendingId}/${kind}`, 'POST'); if (d.status === 'running') d = await waitFor('e', d.id);
    $('status').textContent = kind === 'confirm' ? (d.status === 'done' ? '✅ ' + d.results.join(' • ') : '⚠️ ' + d.results.join(', ')) : 'Cancelled';
    $('card').hidden = true; loadHistory(); }
  catch (e) { $('status').textContent = '⚠️ ' + e.message; }
}
$('confirm').onclick = () => decide('confirm');
$('cancel').onclick = () => decide('cancel');
