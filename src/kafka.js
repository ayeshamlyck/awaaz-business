// Kafka producer. Every event carries an id (for idempotency), the tenant id (also the message key) and the request id.
import { Kafka, logLevel } from 'kafkajs';
import { randomUUID } from 'node:crypto';
export const kafka = new Kafka({ clientId: 'awaaz', brokers: [process.env.KAFKA_BROKER || '127.0.0.1:9092'], logLevel: logLevel.NOTHING,
  connectionTimeout: 1500, requestTimeout: 5000, retry: { retries: 1, initialRetryTime: 300 } });
export const TOPICS = ['voice.command.received', 'command.interpreted', 'command.confirmed', 'domain.events', 'dead-letter'];
let producer;
export async function publish(topic, tenantId, type, payload, requestId) {
  if (process.env.KAFKA_DISABLED === '1') throw new Error('Kafka unavailable');
  try {
    if (!producer) { const p = kafka.producer(); await p.connect(); producer = p; }
    const event = { id: randomUUID(), type, tenantId: String(tenantId), requestId, at: new Date().toISOString(), payload };
    await producer.send({ topic, messages: [{ key: String(tenantId), value: JSON.stringify(event) }] });
    return event;
  } catch (e) { producer = undefined; throw new Error('Kafka unavailable'); }
}
