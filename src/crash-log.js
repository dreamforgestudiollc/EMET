/**
 * Opt-in crash file. index.js passes the path it read from EMET_CRASH_LOG.
 * Unset leaves crash logging off. The line is the type and the stack, after
 * the same secret redaction as the store, so a credential in the message or
 * the stack is not written to the file.
 */
import fs from 'fs';
import { redactText } from './redact.js';

export function writeCrashLog(type, err, filePath) {
  try {
    if (!filePath) return;
    const raw = `[${new Date().toISOString()}] ${type}: ${err?.stack || err?.message || String(err)}\n`;
    fs.appendFileSync(filePath, redactText(raw), 'utf8');
  } catch (_) {}
}
