/**
 * Child for tests/stdio-rejection.test.js. Not a suite.
 * Installs the stdio handler only when src/index.js still calls it, then
 * rejects. With the handler, the process stays up and records EMET-INT-002.
 * Without it, Node exits 1, or this file exits 2.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexSrc = fs.readFileSync(path.join(root, 'src', 'index.js'), 'utf8');
if (!indexSrc.includes('installStdioUnhandledRejection(')) {
  process.stdout.write('NO_HANDLER\n');
  process.exit(2);
}

const { useMemoryErrorLog, flushErrorLog, queryErrorLog } = await import('../src/error-log.js');
const { installStdioUnhandledRejection } = await import('../src/stdio-rejection.js');
useMemoryErrorLog();
const before = process.listenerCount('unhandledRejection');
installStdioUnhandledRejection();
if (process.listenerCount('unhandledRejection') === before) {
  process.stdout.write('NO_HANDLER\n');
  process.exit(2);
}

setTimeout(() => {
  Promise.reject(new Error('stdio probe kept running'));
  Promise.reject(new Error('stdio probe kept running'));
  Promise.reject(new Error('stdio probe kept running'));
}, 20);

setTimeout(async () => {
  await flushErrorLog();
  const rows = await queryErrorLog({ codes: ['EMET-INT-002'] });
  process.stdout.write(`RECORDED ${rows.length}\n`);
  process.exit(0);
}, 300);
