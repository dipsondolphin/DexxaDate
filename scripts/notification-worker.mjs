import {sign} from '../services/runtime.mjs';

const watch = process.argv.includes('--watch');
const origin = process.env.RELATIONSHIP_URL || 'http://127.0.0.1:4102';
let stopping = false;

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });

async function run(path, name) {
  try {
    const response = await fetch(origin + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + sign({sub: 'notification-worker', scope: 'notification-worker'}),
      },
      body: '{}',
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (result.processed || !watch && name === 'notification') {
      process.stdout.write(JSON.stringify(name === 'notification' ? result : {dateCheckIns: result.processed}) + '\n');
    }
  } catch {
    process.stderr.write(name + '_worker_unavailable\n');
    if (!watch) process.exitCode = 1;
  }
}

do {
  await Promise.all([
    run('/internal/notifications/run', 'notification'),
    run('/internal/date-safety/run', 'date_safety'),
  ]);
  if (watch && !stopping) await new Promise(resolve => setTimeout(resolve, 15000));
} while (watch && !stopping);
