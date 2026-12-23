import { languages, tr, money, errorText, resultText } from './i18n.js';
const $ = id => document.getElementById(id);
let socket, token = null, refreshToken = null, role = null, selected = localStorage.getItem('awaaz-language') || 'ur';
if (!languages.includes(selected)) selected = 'ur';
let pendingId = null, pendingCard = null, recorder = null, busy = false;
const t = key => tr(selected,key);
function setLang(lang) {
  selected = languages.includes(lang) ? lang : 'ur'; $('lang').value = selected;
  document.documentElement.lang = selected; document.documentElement.dir = 'rtl';
  localStorage.setItem('awaaz-language',selected);
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-placeholder]').forEach(el => { el.placeholder = t(el.dataset.placeholder); });
  document.querySelectorAll('[data-aria]').forEach(el => el.setAttribute('aria-label', t(el.dataset.aria)));
  $('status').textContent = t('tapSpeak');
}
setLang(selected);
const messageError = d => Object.assign(new Error(d.error || ''), { code: d.code, heard: d.heard });
const fail = (el,e) => { $(el).textContent = errorText(selected,e); };
async function api(path, method = 'GET', body, raw, retried) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body && !raw) headers['Content-Type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: raw ? body : body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && refreshToken && !retried && !path.startsWith('/auth')) {
    const rr = await fetch('/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh: refreshToken }) });
    if (rr.ok) { token = (await rr.json()).access; if (socket) socket.auth = { token }; return api(path, method, body, raw, true); }
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw messageError(d);
  return d;
}
$('sendCode').onclick = async () => {
  try { await api('/auth/otp', 'POST', { phone: $('phone').value }); $('code').hidden = $('verify').hidden = false; $('loginMsg').textContent = t('otpSent'); }
  catch (e) { fail('loginMsg',e); }
};
const line = (ul, text) => { const li = document.createElement('li'); li.textContent = text; ul.append(li); };
const fill = (ul, data, map) => { ul.replaceChildren(); if (!data.length) line(ul,t('empty')); else data.forEach(x => line(ul,map(x))); };
async function loadCustomer() {
  const d = await api('/customer/me');
  fill($('myInvoices'),d.invoices,i => `#${i.number} · ${i.biz} · ${money(selected,i.total)} · ${t(i.status)} · ${t('paid')}: ${money(selected,i.paid)}`);
  fill($('myPayments'),d.payments,p => `💵 ${money(selected,p.amount)} · ${p.biz}`);
  fill($('notes'),d.notifications,n => `🔔 ${resultText(selected,n.message)} · ${n.biz}`);
}
$('verify').onclick = async () => {
  try {
    const d = await api('/auth/verify', 'POST', { phone: $('phone').value, code: $('code').value });
    token = d.access; refreshToken = d.refresh; role = d.role;
    socket = window.io({ auth: { token } });
    if (d.role === 'customer') {
      $('customer').hidden = false; await loadCustomer(); socket.on('notification',() => loadCustomer().catch(() => {}));
    } else {
      socket.on('interpreted', r => arrived('i', r)); socket.on('executed', r => arrived('e', r));
      socket.on('command', e => { $('status').textContent = t(e.status); });
      await startOwner();
    }
    $('login').hidden = true;
  } catch (e) { fail('loginMsg',e); }
};
const waiters = new Map(), early = new Map();
const arrived = (kind, r) => {
  const k = kind + r.id, w = waiters.get(k);
  if (w) { waiters.delete(k); w(r); }
  else { early.set(k,r); if (early.size > 30) early.delete(early.keys().next().value); }
};
const waitFor = (kind, id) => {
  const k = kind + id;
  if (early.has(k)) { const v = early.get(k); early.delete(k); return Promise.resolve(v); }
  return new Promise((res,rej) => {
    const timer = setTimeout(() => { if (waiters.delete(k)) rej(new Error('Took too long. Please try again.')); }, 180000);
    waiters.set(k, value => { clearTimeout(timer); res(value); });
  });
};
const describe = a => {
  const m = x => money(selected,x);
  const fields = {
    create_customer: [`👤 ${a.name}`,`📞 ${a.phone}`],
    create_invoice: [`🧾 ${m(a.amount)}`,`👤 ${a.customer}`,`📦 ${a.item}`],
    record_payment: [`💵 ${m(a.amount)}`,`👤 ${a.customer}`],
    add_stock: [`📦 ${a.item}`,`🔢 ${a.quantity}`,...(a.price ? [`💰 ${m(a.price)}`] : [])],
    send_reminder: [`🔔 ${a.customer}`],
    apply_discount: [`🏷️ ${m(a.amount)}`,`👤 ${a.customer}`],
    query:[`❓ ${t(a.what)}`],
  };
  return [t(a.type),...(fields[a.type] || [])];
};
function showCard(d) {
  pendingCard = d; pendingId = d.id;
  // The owner sees the localized transcript and icons, not the English intermediary.
  $('transcript').textContent = '🗣️ ' + d.transcript;
  $('summary').replaceChildren(); d.actions.forEach(a => describe(a).forEach(txt => line($('summary'),txt)));
  $('choices').replaceChildren(); $('confirm').hidden = !!d.choose; $('card').hidden = false;
  $('confirm').disabled = $('cancel').disabled = false;
  if (d.choose) {
    $('status').textContent = t('needs_choice') + ' · ' + d.choose.name;
    d.choose.options.forEach(o => {
      const b = document.createElement('button'); b.textContent = `👤 ${o.name} 📞 ${o.phone || ''}`;
      b.onclick = async () => { try { showCard(await api(`/commands/${d.id}/choose`,'POST',{ customerId:o.id })); } catch(e) { fail('status',e); } };
      $('choices').append(b);
    });
  } else $('status').textContent = t('ready') + (d.source === 'mock' ? ' · ' + t('mock') : '');
}
async function loadHistory() {
  const [s,list,history] = await Promise.all([api('/commands/summary'),api('/commands/invoices'),api('/commands/history')]);
  $('sales').textContent = money(selected,s.salesToday); $('dues').textContent = money(selected,s.pendingDues);
  $('cacheStatus').textContent = t('cache') + ': ' + t(s.cache?.startsWith('bypass') ? 'bypass' : s.cache) + ' · ' + s.ms + ' ms';
  fill($('history'),list,i => `#${i.number} ${i.customer} · ${money(selected,i.total)} · ${t(i.status)}`);
  fill($('commandHistory'),history,c => {
    const date = c.at ? new Date(c.at).toLocaleString('en-GB',{dateStyle:'short',timeStyle:'short'}) : '';
    return `${t(c.status)} · ${c.transcript || '🎤'} · ${date}`;
  });
}
const refreshHistory = () => loadHistory().catch(e => fail('status',e));
async function handle(operation) {
  if (busy) return;
  busy = true; $('mic').disabled = $('sendTyped').disabled = true; $('card').hidden = true; $('status').textContent = t('understanding');
  try { showCard(await operation()); } catch(e) { fail('status',e); }
  finally { busy = false; $('mic').disabled = $('sendTyped').disabled = false; refreshHistory(); }
}
$('sendTyped').onclick = () => handle(() => api('/commands/text','POST',{ text:$('typed').value }));
async function recordAudio(btn, say, onBlob) {
  if (recorder) { recorder.stop(); return; }
  if (busy) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    const chunks = []; recorder = new MediaRecorder(stream);
    recorder.ondataavailable = e => chunks.push(e.data);
    const timer = setTimeout(() => recorder?.stop(),15000);
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop()); clearTimeout(timer);
      btn.classList.remove('rec'); recorder = null; onBlob(new Blob(chunks,{type:'audio/webm'}));
    };
    recorder.start(); btn.classList.add('rec'); say(t('listen'));
  } catch { say('⚠️ ' + t('mic_denied')); }
}
$('mic').onclick = () => recordAudio($('mic'),text => { $('status').textContent = text; },blob => handle(async () => {
  const {id} = await api('/commands/audio?lang=' + selected,'POST',blob,true);
  const r = await waitFor('i',id); if (r.error) throw messageError(r); return r;
}));
async function startOwner() {
  const b = await api('/business/me');
  if (b.language) setLang(b.language);
  if (!b.language || !b.name) { $('onboard').hidden = false; $('nameStep').hidden = !b.language; return; }
  $('businessNameDisplay').textContent = b.name;
  $('onboard').hidden = true; $('main').hidden = false; await refreshHistory();
}
document.querySelectorAll('#langs button').forEach(btn => btn.onclick = async () => {
  setLang(btn.dataset.l);
  try { await api('/business/setup','POST',{language:selected}); $('nameStep').hidden = false; }
  catch(e) { fail('obMsg',e); }
});
$('lang').onchange = async () => {
  setLang($('lang').value);
  if (role === 'owner' && !$('main').hidden) {
    try { await api('/business/setup','POST',{language:selected}); if (!$('card').hidden && pendingCard) showCard(pendingCard); await refreshHistory(); }
    catch(e) { fail('status',e); }
  } else if (role === 'customer') loadCustomer().catch(() => {});
};
$('nameMic').onclick = () => recordAudio($('nameMic'),text => { $('obMsg').textContent = text; },async blob => {
  try {
    const d = await api('/business/name?lang=' + selected,'POST',blob,true);
    $('obMsg').textContent = '✅ ' + d.name; await startOwner();
  } catch(e) { fail('obMsg',e); }
});
async function decide(kind) {
  if (busy || !pendingId) return;
  busy = true; $('mic').disabled = $('sendTyped').disabled = true; $('confirm').disabled = $('cancel').disabled = true;
  try {
    let d = await api(`/commands/${pendingId}/${kind}`,'POST');
    if (d.status === 'running') { $('status').textContent = t('running'); d = await waitFor('e',d.id); }
    $('status').textContent = kind === 'confirm' ? (d.status === 'done' ? '✅ ' : '⚠️ ') + (d.results || []).map(r => resultText(selected,r)).join(' · ') : t('cancelled');
    $('card').hidden = true; pendingId = null; pendingCard = null; await refreshHistory();
  } catch(e) { fail('status',e); }
  finally { busy = false; $('mic').disabled = $('sendTyped').disabled = false; $('confirm').disabled = $('cancel').disabled = false; }
}
$('confirm').onclick = () => decide('confirm');
$('cancel').onclick = () => decide('cancel');
