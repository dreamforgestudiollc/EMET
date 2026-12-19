/**
 * Stdio unhandled rejections are logged and the process keeps running.
 * The stdio server lives inside the user's AI client. Nothing restarts it.
 * HTTP mode does not install this handler, so Node still exits 1 there.
 *
 * Stderr gets one line: the message only, after secret redaction. No stack,
 * no error object, and no environment value. Opt-in EMET_CRASH_LOG is
 * separate and still receives the redacted stack. Every rejection is
 * EMET-INT-002. The throttle is that code, not the message text, so a burst
 * of distinct messages is one stderr line and one row per minute. Further
 * copies add to a suppressed count, reported on the next line. The throttle
 * is one code, so there is one slot: no stale-slot sweep and no entry cap.
 * A burst that ends with no later rejection still prints that count when the
 * process exits. The row uses the stdio tool-call actor. A store that cannot
 * take the row is not tried again for that copy.
 */
import { redactText } from './redact.js';

export const STDIO_UNHANDLED_REJECTION_CODE = 'EMET-INT-002';
const WINDOW_MS = 60000;
let windowSlot = null;
let exitFlushInstalled = false;

/** The actor src/index.js builds for a stdio tool call with no bearer. */
function stdioProcessActor() {
  return {
    personId: null,
    clientId: 'stdio',
    scopes: [],
    transport: 'stdio',
    authenticated: false
  };
}

export function resetStdioRejectionLimitForTests() {
  windowSlot = null;
}

export function stdioRejectionWindowCount() {
  return windowSlot ? 1 : 0;
}

/** Print a burst that no later rejection carried. Safe to call more than once. */
export function flushStdioRejectionSuppressed() {
  if (!windowSlot || windowSlot.suppressed < 1) return;
  console.error(`[emet] WARNING: unhandled rejection (${windowSlot.suppressed} suppressed)`);
  windowSlot.suppressed = 0;
}

function installExitFlush() {
  if (exitFlushInstalled) return;
  exitFlushInstalled = true;
  process.on('exit', () => {
    try { flushStdioRejectionSuppressed(); } catch { /* stderr is best-effort on the way out */ }
  });
}

export function stdioRejectionMessage(reason) {
  let raw = '';
  if (reason instanceof Error) raw = typeof reason.message === 'string' ? reason.message : '';
  else if (typeof reason === 'string') raw = reason;
  else return '';
  return redactText(raw.replace(/[\r\n]+/g, ' '));
}

export function stdioRejectionLine(reason, suppressed = 0) {
  const message = stdioRejectionMessage(reason);
  const base = message
    ? `[emet] WARNING: unhandled rejection: ${message}`
    : '[emet] WARNING: unhandled rejection';
  return suppressed > 0 ? `${base} (${suppressed} suppressed)` : base;
}

function defaultRecord(input) {
  return import('./persons.js').then((persons) => import('./error-log.js').then((mod) => {
    return persons.actorStore.run(stdioProcessActor(), () => mod.recordError(input));
  }));
}

export function logStdioUnhandledRejection(reason, record, now = Date.now()) {
  if (windowSlot && now - windowSlot.at < WINDOW_MS) {
    windowSlot.suppressed += 1;
    return Promise.resolve();
  }
  const suppressed = windowSlot ? windowSlot.suppressed : 0;
  windowSlot = { at: now, suppressed: 0 };
  console.error(stdioRejectionLine(reason, suppressed));
  try {
    const write = typeof record === 'function' ? record : defaultRecord;
    const pending = write({
      emet_code: STDIO_UNHANDLED_REJECTION_CODE,
      class_code: 'INTERNAL_ERROR',
      tool: 'unhandled_rejection'
    });
    const settled = pending && typeof pending.then === 'function' ? pending : Promise.resolve();
    return settled.catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

export function installStdioUnhandledRejection(options = {}) {
  installExitFlush();
  process.on('unhandledRejection', (reason) => {
    const crash = options && options.crashLog;
    if (typeof crash === 'function') {
      try { crash(reason); } catch { /* the crash file is optional */ }
    }
    logStdioUnhandledRejection(reason, options && options.record);
  });
}
