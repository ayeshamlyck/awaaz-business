
import express, { Router } from 'express';
import { transcribe, validAudio, LANGS } from './stt.js';
import { translateSpeech } from './translation.js';
import { interpret } from './llm.js';
import { Actions } from './actions.js';

export const evalRoute = Router();

evalRoute.post('/run', express.raw({ type: 'audio/*', limit: '1mb' }), async (req, res) => {
  const lang = String(req.query.lang);

  if (!validAudio(req.body) || !LANGS.includes(lang)) {
    return res.status(400).json({
      error: 'Audio or language not valid'
    });
  }

  const t0 = Date.now();

  try {
    const r = await transcribe(req.body, lang, {
      displayScript: false
    });

    const basic = {
      transcript: r.transcript,
      originalTranscript: r.transcript,
      confidence: r.confidence,
      sttSource: r.sttSource,
      sttModel: r.sttModel
    };

    if (!r.transcript || r.confidence < 0.25) {
      return res.json({
        ...basic,
        question: 'Unclear audio',
        actions: null,
        source: 'rejected',
        ms: Date.now() - t0
      });
    }

    let translated;

    try {
      translated = await translateSpeech(r, lang);
    } catch (e) {
      console.error('Translation failed:', e.name, e.message);

      return res.json({
        ...basic,
        question: 'Translation unavailable',
        actions: null,
        source: 'translation_failed',
        ms: Date.now() - t0
      });
    }

    const i = await interpret(translated.english, lang, {
      mock: translated.translationSource === 'mock'
    });

    const parsed = Actions.safeParse(i.actions);

    res.json({
      ...basic,
      transcript: translated.transcript,
      english: translated.english,
      translationSource: translated.translationSource,
      translationSource: translated.translationSource,
      translationModel: translated.translationModel,
      question: i.question,
      actions: parsed.success ? parsed.data : null,
      source: i.source,
      llmModel: i.model,
      ms: Date.now() - t0
    });

  } catch (e) {
    console.error('eval failed:', e.name);

    res.status(502).json({
      error: 'Pipeline failed'
    });
  }
});
