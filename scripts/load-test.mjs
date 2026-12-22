import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';

const total = 500;
const concurrency = 25;
const times = [];
const paths = ['/health', '/', '/app.js'];
let next = 0, success = 0, failed = 0;
const start = performance.now();

await Promise.all(Array.from({ length: concurrency }, async () => {
  while (next < total) {
    const i = next++;
    const t = performance.now();
    try {
      const r = await fetch('http://127.0.0.1:3010' + paths[i % paths.length], {
        signal: AbortSignal.timeout(5000)
      });
      await r.arrayBuffer();
      if (r.ok) success++;
      else failed++;
    } catch {
      failed++;
    }
    times.push(performance.now() - t);
  }
}));

const seconds = (performance.now() - start) / 1000;
times.sort((a,b) => a-b);

const results = {
  totalRequests: total,
  concurrentWorkers: concurrency,
  successfulRequests: success,
  failedRequests: failed,
  successRatePercent: success / total * 100,
  requestsPerSecond: +(total / seconds).toFixed(2),
  averageLatencyMs: +(times.reduce((a,b) => a+b,0) / total).toFixed(2),
  p95LatencyMs: +times[Math.ceil(total * 0.95)-1].toFixed(2),
  durationSeconds: +seconds.toFixed(2)
};

console.table(results);
writeFileSync('docs/performance/load-test.json', JSON.stringify(results, null, 2));

