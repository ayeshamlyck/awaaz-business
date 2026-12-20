// Run with: npm run check-llm. Prints the status only, never the key.
const key = process.env.GROQ_API_KEY;
if (!key) { console.log('PROBLEM: GROQ_API_KEY is missing in .env'); process.exit(1); }
const model = process.env.LLM_MODEL || 'llama-3.3-70b-versatile';
const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
  method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model, max_tokens: 5, messages: [{ role: 'user', content: 'Reply with the word OK' }] }),
}).catch(e => { console.log('PROBLEM: cannot reach Groq:', e.message); process.exit(1); });
const d = await r.json().catch(() => ({}));
console.log('HTTP status:', r.status, '| model:', model);
console.log(r.ok ? 'WORKS: Groq is ready.' : 'PROBLEM: ' + (d.error?.message || 'unknown'));
