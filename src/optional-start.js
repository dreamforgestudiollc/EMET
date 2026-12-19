/**
 * Start an optional background task. A failed import or a thrown starter
 * writes one stderr line and does not stop startup.
 * The line is the module name and err.message only. No stack, no error
 * object, and no environment value. Secret text in the message is masked.
 */
import { redactText } from './redact.js';

export function optionalStartWarning(moduleName, err) {
  const raw = err && typeof err.message === 'string' ? err.message : '';
  const message = redactText(raw.replace(/[\r\n]+/g, ' '));
  return `[emet] WARNING: ${moduleName} failed to start: ${message}`;
}

export function reportOptionalStartFailure(moduleName, err) {
  console.error(optionalStartWarning(moduleName, err));
}

/** load() performs the import and the start. A rejection is a warning, then success. */
export function startOptional(moduleName, load) {
  return Promise.resolve().then(load).catch((err) => {
    reportOptionalStartFailure(moduleName, err);
  });
}
