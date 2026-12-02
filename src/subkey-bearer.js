/**
 * Sub-key sign-in on POST /mcp.
 *
 * A connector that stores headers sends:
 *   Authorization: Bearer emk_<key_id>_<secret>
 *   X-EMET-Source: <source tag>
 *
 * The tag must be the tag on that key. The consent is the key door: read
 * and write, login tag is that tag, and the login is not the owner.
 * There is no authorize page and no passphrase.
 *
 * The bearer is not an OAuth access token. It is not written on the auth
 * object, and callers do not log it.
 */

import { KEY_SCOPES, keySubject } from './key-door.js';
import { verifyPresentedKey, isWellFormedSubkey } from './subkeys.js';

/** HTTP header name. Node lowercases incoming header names to this value. */
export const SUBKEY_SOURCE_HEADER = 'x-emet-source';
/** The name a client config writes. Header names are case-insensitive. */
export const SUBKEY_SOURCE_HEADER_NAME = 'X-EMET-Source';

export function bearerValue(header) {
  if (typeof header !== 'string') return '';
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return match ? match[1] : '';
}

/** True only for a full emk_<key_id>_<secret>. A prefix is not enough. */
export function isSubkeyBearer(token) {
  return isWellFormedSubkey(token);
}

/**
 * One source tag, or a refusal. A repeated header and a comma are refused.
 * The tag is not trusted until verifyPresentedKey matches it to the key.
 */
export function readSourceHeader(headers) {
  const raw = headers && headers[SUBKEY_SOURCE_HEADER];
  if (Array.isArray(raw) || raw == null) return { ok: false, tag: '' };
  const tag = String(raw).trim();
  if (!tag || /[\s,]/.test(tag)) return { ok: false, tag: '' };
  return { ok: true, tag };
}

/**
 * Verify the bearer and build the auth object the MCP handler already
 * reads for a key door. The returned object does not contain the key.
 */
export async function subkeyBearerAuth(deps, { authorization, source, registry, now } = {}) {
  const token = bearerValue(authorization);
  const verified = await verifyPresentedKey(deps, {
    token,
    tag: typeof source === 'string' ? source : '',
    registry,
    now
  });
  const parsed = verified.expires_at ? Date.parse(verified.expires_at) : NaN;
  const expiresAt = Number.isFinite(parsed)
    ? Math.floor(parsed / 1000)
    : Math.floor(Date.now() / 1000) + 60;
  return {
    clientId: 'subkey',
    scopes: [...KEY_SCOPES],
    expiresAt,
    extra: {
      subject: keySubject(verified.tag),
      sourceTag: verified.tag,
      grantId: null,
      door: 'key',
      keyId: verified.key_id
    }
  };
}

/** A refusal a client can read. The key is never copied into it. */
export function publicSubkeyRefusal(err) {
  const raw = err && err.message ? String(err.message) : '';
  if (!raw || raw.includes('emk_') || raw.includes('emn_') || raw.includes('emh_')) {
    return 'This key was refused. Nothing was granted.';
  }
  if (/pass source/i.test(raw)) {
    return `${SUBKEY_SOURCE_HEADER_NAME} must name the tag on this key. Nothing was granted.`;
  }
  return raw;
}
