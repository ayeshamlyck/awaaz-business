import test from 'node:test';
import assert from 'node:assert/strict';
import { translateSpeech } from '../src/translation.js';
import { interpret } from '../src/llm.js';
import { Actions } from '../src/actions.js';
import { languages, tr, resultText, errorText } from '../public/i18n.js';
test('mock speech is labelled and never invokes live translation', async () => {
  process.env.GROQ_API_KEY = 'test';
  const input = 'Ahmed has paid 500';
  const r = await translateSpeech({ transcript: input, sttSource:'mock' }, 'ur');
  assert.equal(r.translationSource, 'mock');
  assert.equal(r.english, input);
  assert.equal((await interpret(r.english, 'ur', { mock:true })).source,'mock');
  delete process.env.GROQ_API_KEY;
});
test('local English translation is labelled; untranslated audio fails closed', async () => {
  delete process.env.GROQ_API_KEY;
  const r = await translateSpeech({ transcript:'احمد نے پانچ سو دیے', english:'Ahmed paid 500', sttSource:'local', sttModel:'base' },'ur');
  assert.equal(r.translationSource,'local-whisper');
  await assert.rejects(translateSpeech({ transcript:'احمد', english:'احمد', sttSource:'local' },'ur'), /Translation unavailable/);
  await assert.rejects(translateSpeech({ transcript:'احمد', sttSource:'groq' },'ur'), /Translation unavailable/);
});
test('separate calls translate Punjabi before interpreting English', async () => {
  process.env.GROQ_API_KEY = 'test';
  const original = 'ਅਹਿਮਦ ਨੇ ਪੰਜ ਸੌ ਦਿੱਤੇ';
  const display = 'احمد نے پنج سو دتے';
  const english = 'Ahmed paid 500';
  let calls = [];
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    return { ok:true, json:async()=>({ choices:[{message:{content:JSON.stringify(calls.length === 1 ? {english,display} : {actions:[{type:'record_payment',customer:'Ahmed',amount:500}],question:null})}}] }) };
  };
  try {
    const translated = await translateSpeech({transcript:original,sttSource:'groq'},'pa');
    assert.equal(translated.originalTranscript,original);
    assert.equal(translated.transcript,display);
    assert.equal(translated.english,english);
    assert.equal(translated.translationSource,'groq');
    const r = await interpret(translated.english,'pa');
    assert.equal(Actions.parse(r.actions)[0].amount,500);
    assert.equal(calls.length,2);
    assert.equal(calls[0].messages.at(-1).content,original);
    assert.equal(calls[1].messages.at(-1).content,english);
  } finally {globalThis.fetch=fetchOriginal;delete process.env.GROQ_API_KEY;}
});
test('owner interface supports five scripts and localised business results', () => {
  assert.equal(languages.length,5);
  for(const lang of languages){
    for(const key of ['brand','login','confirm','cancel','payment_recorded','translation_failed','done']){
      assert.match(tr(lang,key),/[\u0600-\u06ff]/);
      assert.notEqual(tr(lang,key),tr(lang,'error'));
    }
    assert.match(resultText(lang,'Sales today: Rs. 500'),/500/);
    assert.match(errorText(lang,{code:'unknown_customer'}),/[\u0600-\u06ff]/);
  }
});
