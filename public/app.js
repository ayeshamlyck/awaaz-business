const $ = id => document.getElementById(id);
let token = null, pendingId = null, recorder = null;
async function api(path, method = 'GET', body, raw) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body && !raw) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d.error || 'Something went wrong') + (d.heard ? ` (heard: "${d.heard}")` : '') + (d.source ? ` [${d.source}]` : ''));
  return d;
}
$('sendCode').onclick = async () => {
  try { await api('/auth/otp', 'POST', { phone: $('phone').value });
    $('code').hidden = $('verify').hidden = false; $('loginMsg').textContent = 'Code printed in the server terminal'; }
  catch (e) { $('loginMsg').textContent = e.message; }
};
$('verify').onclick = async () => {
  try { token = (await api('/auth/verify', 'POST', { phone: $('phone').value, code: $('code').value })).access;
    $('login').hidden = true; $('main').hidden = false; loadHistory(); }
  catch (e) { $('loginMsg').textContent = e.message; }
};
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
  $('card').hidden = false; $('status').textContent = 'Ready to confirm [' + d.source + ']';
}
async function loadHistory() {
  const list = await api('/commands/invoices'); $('history').replaceChildren();
  list.forEach(i => line($('history'), `#${i.number}  Rs. ${i.total}  ${i.status}`));
}
async function handle(promise) {
  $('card').hidden = true; $('status').textContent = 'Understanding...';
  try { showCard(await promise); } catch (e) { $('status').textContent = '⚠️ ' + e.message; }
}
$('sendTyped').onclick = () => handle(api('/commands/text', 'POST', { text: $('typed').value }));
$('mic').onclick = async () => {
  if (recorder) { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    recorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop()); clearTimeout(timer);
      $('mic').classList.remove('rec'); recorder = null;
      handle(api('/commands/audio?lang=' + $('lang').value, 'POST', new Blob(chunks, { type: 'audio/webm' }), true));
    };
    const timer = setTimeout(() => recorder?.stop(), 15000); // max 15 seconds
    recorder.start(); $('mic').classList.add('rec'); $('status').textContent = 'Listening... tap to stop';
  } catch { $('status').textContent = '⚠️ Microphone not allowed'; }
};
async function decide(kind) {
  try { const d = await api(`/commands/${pendingId}/${kind}`, 'POST');
    $('status').textContent = kind === 'confirm' ? (d.status === 'done' ? '✅ ' + d.results.join(' • ') : '⚠️ ' + d.results.join(', ')) : 'Cancelled';
    $('card').hidden = true; loadHistory(); }
  catch (e) { $('status').textContent = '⚠️ ' + e.message; }
}
$('confirm').onclick = () => decide('confirm');
$('cancel').onclick = () => decide('cancel');
