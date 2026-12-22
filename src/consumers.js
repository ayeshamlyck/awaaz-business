// Four consumer groups: pipeline (AI stages), executor (runs confirmed actions), notifier (customer messages + cache), audit (records every event).
import { readFile, rm } from 'node:fs/promises';
import { kafka, TOPICS, publish } from './kafka.js';
import { Processed, AuditLog } from './models.js';
import { runAsTenant } from './tenant.js';
import { emit } from './realtime.js';
import { transcribe } from './stt.js';
import { translateSpeech } from './translation.js';
import { buildCommand, finishCommand, rejectCommand } from './commands.js';
import { onDomainEvent } from './notify.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function pipeline(e) {
  const { commandId, file, lang } = e.payload;
  let r, out;
  try { r = await transcribe(await readFile(file), lang, { displayScript: false }); }
  catch { out = await rejectCommand({ id: commandId, language: lang, errorCode: 'speech_failed', error: 'Speech service failed. Please try again.' }); }
  if (!out && (!r.transcript || r.confidence < 0.25)) out = await rejectCommand({ id: commandId, transcript: r.transcript, language: lang, errorCode: 'unclear_audio', error: 'I could not hear you clearly. Please repeat.' });
  if (!out) {
    emit(`tenant:${e.tenantId}`, 'command', { status: 'translating', id: commandId });
    let translated;
    try { translated = await translateSpeech(r, lang); }
    catch { out = await rejectCommand({ id: commandId, transcript: r.transcript, language: lang, errorCode: 'translation_failed', error: 'Translation unavailable. Please try again.' }); }
    if (!out) out = await buildCommand(translated.english, translated.transcript, lang, commandId, translated);
  }
  emit(`tenant:${e.tenantId}`, 'interpreted', { id: commandId, ...out.body });
  await publish('command.interpreted', e.tenantId, 'command.interpreted', { commandId, ok: out.status === 200 }, e.requestId);
}
const GROUPS = {
  pipeline: { topics: ['voice.command.received'], handle: pipeline, cleanup: e => rm(e.payload.file, { force: true }) }, // raw audio is deleted as soon as it is processed
  executor: { topics: ['command.confirmed'], handle: e => finishCommand(e.payload.commandId, e.tenantId, e.requestId, true) },
  notifier: { topics: ['domain.events'], handle: e => onDomainEvent(e.tenantId, e.payload) },
  audit: { topics: TOPICS, handle: e => AuditLog.create({ topic: e.topic, eventId: e.id, type: e.type, requestId: e.requestId }) },
};
async function handleMessage(group, topic, message) {
  const e = JSON.parse(message.value.toString()); e.topic = topic;
  const g = GROUPS[group];
  if (await Processed.exists({ group, eventId: e.id })) return; // idempotent: a repeated event is ignored
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) { // retry, then dead-letter
    try {
      await runAsTenant(e.tenantId, () => g.handle(e)); // the tenant comes from the event
      await Processed.create({ group, eventId: e.id }).catch(() => {});
      console.log(JSON.stringify({ event: 'kafka.handled', group, topic, eventId: e.id, requestId: e.requestId }));
      return g.cleanup?.(e);
    } catch (err) { lastError = err; await sleep(500 * attempt); }
  }
  console.error(JSON.stringify({ event: 'kafka.dead_letter', group, topic, eventId: e.id, requestId: e.requestId, error: lastError.name }));
  await publish('dead-letter', e.tenantId, 'dead-letter', { group, topic, eventId: e.id, error: lastError.name }, e.requestId).catch(() => {});
  await g.cleanup?.(e);
}
const started = new Set();
export async function startConsumers() { // keeps trying in the background, so the API works even when Kafka is down
  for (;;) {
    try {
      const admin = kafka.admin(); await admin.connect();
      await admin.createTopics({ topics: TOPICS.map(topic => ({ topic, numPartitions: 1 })) }); await admin.disconnect();
      for (const [group, g] of Object.entries(GROUPS)) {
        if (started.has(group)) continue;
        const c = kafka.consumer({ groupId: group });
        await c.connect();
        for (const t of g.topics) await c.subscribe({ topic: t });
        await c.run({ eachMessage: ({ topic, message }) => handleMessage(group, topic, message) });
        started.add(group);
      }
      return console.log('Kafka consumers running: ' + [...started].join(', '));
    } catch (e) { console.error('Kafka unavailable (voice features are off). Retrying in 10 s'); await sleep(10_000); }
  }
}
