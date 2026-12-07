import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * `server.json` in the user data folder (#48): where the OBS plugin finds Chatto's port, and
 * the token for the control API (#43). Written once the local server is up, removed on quit.
 * Only the signed-in Windows user can read their AppData, so the token stays on this account.
 */
export interface ServerInfo {
  app: 'chatto';
  version: string;
  port: number;
  /** Bearer token for `/api/control/*`; new on every launch. */
  token: string;
  /** Version of the plugin-facing API; 2 adds the control API. */
  api: number;
  pid: number;
  /** Only while MCP is on (#33): where the stdio bridge sends messages, and its token. */
  mcp?: { path: string; token: string };
}

/** The plugin-facing API version reported at `/api/ping` and in `server.json`. */
export const PLUGIN_API_VERSION = 2;

export const newControlToken = (): string => randomBytes(32).toString('hex');

export function writeServerInfo(path: string, info: ServerInfo): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, JSON.stringify(info, null, 2), { mode: 0o600 });
  // Replace in one step so the plugin never reads half a file.
  renameSync(temp, path);
}

export function removeServerInfo(path: string): void {
  rmSync(path, { force: true });
}

/** Constant-time comparison of a presented bearer token with the expected one. */
export function tokenMatches(header: string | undefined, token: string): boolean {
  const presented = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  const a = Buffer.from(presented);
  const b = Buffer.from(token);
  return token.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
