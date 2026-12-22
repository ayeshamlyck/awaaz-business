// Separate stage (b). Translate, never interpret or execute. Mock and local modes are explicit.
import { translateToEnglish } from './llm.js';
const SCRIPT = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\u0a00-\u0a7f\u0900-\u097f]/;
export async function translateSpeech(speech, lang) {
  const transcript = String(speech?.transcript || '').trim();
  if (!transcript) throw new Error('Translation unavailable');
  if (speech.sttSource === 'mock') return { ...speech, originalTranscript: transcript, english: transcript, translationSource: 'mock', translationModel: 'mock' };
  if (process.env.GROQ_API_KEY) {
    const r = await translateToEnglish(transcript, lang);
    return { ...speech, originalTranscript: transcript, transcript: r.display, english: r.english, translationSource: 'groq', translationModel: r.model };
  }
  const english = String(speech.english || '').trim();
  if (speech.sttSource === 'local' && english && /[a-z]/i.test(english) && !SCRIPT.test(english)) {
    return { ...speech, originalTranscript: transcript, english, translationSource: 'local-whisper', translationModel: speech.sttModel };
  }
  throw new Error('Translation unavailable');
}
