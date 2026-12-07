import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newControlToken, removeServerInfo, tokenMatches, writeServerInfo } from './server-info';

describe('server.json (#48)', () => {
  it('writes the port and token for the OBS plugin and removes them on quit', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'chatto-info-')), 'nested', 'server.json');
    const info = { app: 'chatto' as const, version: '1.0.0', port: 4821, token: newControlToken(), api: 2, pid: 1 };
    writeServerInfo(path, info);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(info);
    writeServerInfo(path, { ...info, port: 4822 });
    expect(JSON.parse(readFileSync(path, 'utf8')).port).toBe(4822);
    removeServerInfo(path);
    expect(existsSync(path)).toBe(false);
    removeServerInfo(path);
  });

  it('makes long random tokens and compares them exactly', () => {
    const token = newControlToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(newControlToken()).not.toBe(token);
    expect(tokenMatches(`Bearer ${token}`, token)).toBe(true);
    expect(tokenMatches(`Bearer ${token.slice(1)}`, token)).toBe(false);
    expect(tokenMatches(token, token)).toBe(false);
    expect(tokenMatches(undefined, token)).toBe(false);
    expect(tokenMatches('Bearer ', '')).toBe(false);
  });
});
