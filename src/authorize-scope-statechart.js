/**
 * Authorize scope decision.
 *
 * Advertised scopes are emet.read and emet.write. A spec-compliant client
 * requests every advertised scope. emet.console is not advertised. The
 * console asks for that scope by itself.
 *
 * A request that still carries emet.console beside emet.read or emet.write
 * is a normal MCP consent. emet.console is dropped. The grant is the
 * remaining scopes.
 *
 * A console consent is scope emet.console alone. Mixed with an invite, or
 * with any scope other than emet.read or emet.write, it is refused.
 * A grant is never emet.console together with emet.read or emet.write.
 *
 * Served on /statechart. The picture is docs/authorize-scope-statechart.md.
 */

import { CONSOLE_SCOPE } from './console-session.js';

export const ADVERTISED_SCOPES = Object.freeze(['emet.read', 'emet.write']);

const MCP_SCOPE = new Set(ADVERTISED_SCOPES);

export function parseScopeList(scopes) {
  if (Array.isArray(scopes)) return scopes.map((s) => String(s).trim()).filter(Boolean);
  if (typeof scopes === 'string') return scopes.split(' ').map((s) => s.trim()).filter(Boolean);
  return [];
}

/** True when a grant would carry the console scope and an MCP or owner scope. */
export function grantMixesConsole(scopes) {
  const list = parseScopeList(scopes);
  if (!list.includes(CONSOLE_SCOPE)) return false;
  return list.some((s) => s === 'emet.read' || s === 'emet.write' || s === 'emet' || s === '*');
}

/**
 * @param {{ scopes?: string[]|string, invite?: boolean, door?: string }} input
 * door is owner, key, or invite. invite true wins over door.
 */
export function authorizeScopeDecision({ scopes, invite = false, door = 'owner' } = {}) {
  const list = parseScopeList(scopes);
  const hasConsole = list.includes(CONSOLE_SCOPE);
  const mcp = list.filter((s) => MCP_SCOPE.has(s));
  const other = list.filter((s) => s !== CONSOLE_SCOPE && !MCP_SCOPE.has(s));
  const consoleFlow = hasConsole && list.length === 1 && list[0] === CONSOLE_SCOPE;
  const generic = hasConsole && mcp.length > 0 && other.length === 0;
  const inviteOn = invite === true || door === 'invite' || door === 'member' || door === 'guest';
  const keyDoor = !inviteOn && door === 'key';
  const which = inviteOn ? 'invite' : (keyDoor ? 'key' : 'owner');

  if (hasConsole && !generic && (inviteOn || !consoleFlow)) {
    return {
      outcome: 'reject',
      reason: inviteOn ? 'console_invite' : 'console_mixed',
      scopes: [],
      console: false,
      door: which
    };
  }
  if (consoleFlow) {
    return {
      outcome: keyDoor ? 'console_key' : 'console_owner',
      reason: 'console',
      scopes: [CONSOLE_SCOPE],
      console: true,
      door: which
    };
  }
  const prefix = generic ? 'generic' : 'mcp';
  const outcome = which === 'invite' ? `${prefix}_invite` : (which === 'key' ? `${prefix}_key` : `${prefix}_owner`);
  return {
    outcome,
    reason: generic ? 'drop_console' : 'mcp',
    scopes: generic ? mcp : list,
    console: false,
    door: which
  };
}

export const AUTHORIZE_SCOPE_MERMAID = `stateDiagram-v2
  [*] --> Requested
  Requested --> ConsoleOnly: scope is emet.console
  Requested --> Generic: emet.console beside emet.read or emet.write
  Requested --> Mcp: no emet.console
  Requested --> RejectMixed: emet.console beside another scope
  ConsoleOnly --> ConsoleOwner: owner door
  ConsoleOnly --> ConsoleKey: key door
  ConsoleOnly --> RejectInvite: invite
  Generic --> OwnerGrant: owner door, console dropped
  Generic --> KeyGrant: key door, console dropped
  Generic --> InviteGrant: invite, console dropped
  Mcp --> OwnerGrant: owner door
  Mcp --> KeyGrant: key door
  Mcp --> InviteGrant: invite
  RejectInvite --> [*]
  RejectMixed --> [*]
  ConsoleOwner --> [*]
  ConsoleKey --> [*]
  OwnerGrant --> [*]
  KeyGrant --> [*]
  InviteGrant --> [*]`;

export const AUTHORIZE_SCOPE_STEPS = Object.freeze([
  'Advertised scopes are emet.read and emet.write. scopes_supported on the authorization server and on the protected resource lists those two. emet.console is not in the list. The console requests emet.console on its own authorize URL.',
  'ConsoleOnly is scope emet.console and nothing else. The owner door asks for the admin password and grants emet.console. The key door grants emet.console bound to the key. An invite on that consent is refused. Nothing is granted.',
  'Generic is emet.console beside emet.read, emet.write, or both, and no other scope. The consent is the owner door, the key door, or an invite. emet.console is dropped. The grant is the read and write scopes that remain. A key-door grant is bound to the tag on the key.',
  'Mcp is a request with no emet.console. The owner door, the key door, and an invite grant the scopes the client asked for. An owner request with an empty scope list stays the owner alias emet.',
  'RejectMixed is emet.console beside a scope that is not emet.read or emet.write, including the owner alias emet. Nothing is granted.',
  'A granted token carries emet.console only on a console consent. It does not carry emet.console together with emet.read or emet.write.'
]);

const SAMPLE_REQUESTS = Object.freeze([
  { name: 'console_only', scopes: ['emet.console'] },
  { name: 'generic', scopes: ['emet.read', 'emet.write', 'emet.console'] },
  { name: 'mcp', scopes: ['emet.read', 'emet.write'] },
  { name: 'console_alias', scopes: ['emet.console', 'emet'] },
  { name: 'read_and_console', scopes: ['emet.read', 'emet.console'] }
]);

/** The sample the diagram walks: five requests, three doors. */
export function authorizeScopeRows() {
  const rows = [];
  for (const request of SAMPLE_REQUESTS) {
    for (const door of ['owner', 'key', 'invite']) {
      rows.push({
        request: request.name,
        ...authorizeScopeDecision({ scopes: request.scopes, door, invite: door === 'invite' })
      });
    }
  }
  return rows;
}
