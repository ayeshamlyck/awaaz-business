const $ = id => document.getElementById(id);
const ITEMS = [
  'Send an invoice of Rs. 5,000 to Ahmed for the sewing machine', 'Ahmed has paid Rs. 2,000 today', 'Add 50 packets of tea at Rs. 400 each',
  'Remind Bilal about his pending payment', 'How much did I sell today?', 'Who still owes me money?', 'Add a new customer, Sana, phone number 0300-1234567',
  'Give Ahmed Rs. 500 off', 'YOUR OWN command (not from the examples), say it naturally', 'YOUR OWN command #2 (try a correction like "no, make it 6,000")'];
const LEGACY_ITEMS = [...ITEMS];
ITEMS[7] = 'Add twelve notebooks at Rs. 80 each and remind Bilal about his pending payment';
ITEMS[8] = 'Record a payment of Rs. 700 from Sana, no, make it Rs. 900';
ITEMS[9] = 'Book a bus ticket for me (should refuse)';
let token = null, rec = null, data = JSON.parse(localStorage.getItem('awaazEval') || '{}');
for (const items of Object.values(data)) for (const [i, entry] of Object.entries(items)) entry.intended ??= LEGACY_ITEMS[i];
const save = () => localStorage.setItem('awaazEval', JSON.stringify(data));
async function api(path, body, raw) {
  const r = await fetch(path, { method: 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(raw ? {} : { 'Content-Type': 'application/json' }) }, body: raw ? body : JSON.stringify(body) });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Error'); return d;
}
$('sendCode').onclick = () => api('/auth/otp', { phone: $('phone').value }).then(() => { $('msg').textContent = 'Code is in the server terminal'; }, e => { $('msg').textContent = e.message; });
$('verify').onclick = () => api('/auth/verify', { phone: $('phone').value, code: $('code').value }).then(d => { token = d.access; $('login').hidden = true; $('app').hidden = false; render(); }, e => { $('msg').textContent = e.message; });
function record(btn, cb) {
  if (rec) { rec.stop(); return; }
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    const chunks = []; rec = new MediaRecorder(stream); rec.ondataavailable = e => chunks.push(e.data);
    const t = setTimeout(() => rec?.stop(), 15000);
    rec.onstop = () => { stream.getTracks().forEach(x => x.stop()); clearTimeout(t); rec = null; btn.textContent = '⏳'; cb(new Blob(chunks, { type: 'audio/webm' })); };
    rec.start(); btn.textContent = '⏹️ stop';
  }).catch(() => alert('Microphone not allowed'));
}
function render() {
  const lang = $('lang').value; data[lang] ??= {};
  $('rows').replaceChildren(...ITEMS.map((text, i) => {
    const d = data[lang][i] || {}, div = document.createElement('div'); div.className = 'row';
    const b = document.createElement('button'); b.textContent = d.transcript !== undefined ? '🎤 again' : '🎤 record';
    b.onclick = () => record(b, async blob => {
      try { const r = await api('/eval/run?lang=' + lang, blob, true); data[lang][i] = { ...r, intended: text, tOK: false, eOK: false, uOK: false }; } catch (e) { alert(e.message); }
      save(); render();
    });
    const info = document.createElement('div');
    info.innerHTML = `<b>${i + 1}. </b>`; info.append(d.intended && d.intended !== text ? 'Previous: ' + d.intended + ' | New recording: ' + text : text);
    const out = document.createElement('pre'); out.textContent = d.transcript === undefined ? '' :
      `Original: ${d.originalTranscript ?? d.transcript}\nDisplay: ${d.transcript}\nEnglish: ${d.english ?? '(not available; re-record legacy entries)'}\nSTT: ${d.sttSource ?? 'legacy'} / ${d.sttModel ?? '-'}\nTranslation: ${d.translationSource ?? 'not available'} / ${d.translationModel ?? '-'}\nInterpretation: ${d.llmModel ?? '-'}\nAction: ${d.question ? 'ASKS: ' + d.question : JSON.stringify(d.actions)}  [${d.source}, ${d.ms} ms, conf ${d.confidence}]`;
    div.append(info, b, out);
    if (d.transcript !== undefined) for (const [k, label] of [['tOK', 'Transcript correct'], ['eOK', 'Translation correct'], ['uOK', 'Understood / refused correctly']]) {
      const l = document.createElement('label'), c = document.createElement('input'); c.type = 'checkbox'; c.checked = d[k];
      c.onchange = () => { d[k] = c.checked; save(); summary(); }; l.append(c, ' ' + label + '  '); div.append(l);
    }
    return div;
  }));
  summary();
}
function summary() {
  const rows = ['<tr><th>Language</th><th>Tested</th><th>Transcription OK</th><th>Translation OK</th><th>Understanding OK</th></tr>'];
  for (const [lang, items] of Object.entries(data)) {
    const v = Object.values(items).filter(x => x.sttSource && x.sttSource !== 'mock' && x.translationSource !== 'mock' && x.source !== 'mock'); if (!v.length) continue;
    const pct = k => Math.round(100 * v.filter(x => x[k]).length / v.length) + '%';
    rows.push(`<tr><td>${lang}</td><td>${v.length}</td><td>${pct('tOK')}</td><td>${pct('eOK')}</td><td>${pct('uOK')}</td></tr>`);
  }
  $('sum').innerHTML = rows.join('');
}
$('lang').onchange = render;
$('csv').onclick = () => {
  const q = s => '"' + String(s ?? '').replace(/^[=+@-]/, m => "'" + m).replaceAll('"', '""') + '"';
  const lines = ['language,item,intended,original_transcript,display_transcript,english,action,transcript_ok,translation_ok,understood_ok,confidence,ms,stt_source,stt_model,translation_source,translation_model,interpretation_source,interpretation_model'];
  for (const [lang, items] of Object.entries(data)) for (const [i, x] of Object.entries(items)) if (x.transcript !== undefined)
    lines.push([lang, +i + 1, x.intended ?? ITEMS[i], x.originalTranscript ?? x.transcript, x.transcript, x.english, x.question ? 'ASKS ' + x.question : JSON.stringify(x.actions), x.tOK, x.eOK, x.uOK, x.confidence, x.ms, x.sttSource ?? 'legacy', x.sttModel, x.translationSource, x.translationModel, x.source, x.llmModel].map(q).join(','));
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = 'awaaz-evaluation.csv'; a.click();
};
