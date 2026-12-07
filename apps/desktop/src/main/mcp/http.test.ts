import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { defaultAlertSettings, type ChatTheme } from '@chatto/core';
import { PRESET_THEMES } from '@chatto/chat-ui/themes';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatHub } from '../chat-hub';
import { LocalServer } from '../server';
import { Confirmations } from './confirmations';
import { DraftStore } from './drafts';
import { handleMcp, type McpEndpoint } from './http';
import type { McpAnswer, McpHost, McpOutcome, McpQuestion } from './server';

const TOKEN = 'c'.repeat(64);
const custom = (id: string, name: string): ChatTheme => ({ ...PRESET_THEMES[1]!, id, name, builtIn: false });

function fakeHost() {
  const themes: ChatTheme[] = [...PRESET_THEMES, custom('custom-a', 'A'), custom('custom-b', 'B')];
  const confirmations = new Confirmations<McpQuestion, McpAnswer, McpOutcome>();
  const host: McpHost = {
    version: '0.0.0-test',
    themes: () => themes,
    library: () => ({ folders: [{ id: 'f1', name: 'Games' }], folderOf: { 'custom-a': 'f1' }, collapsed: [] }),
    selectedThemes: () => ({ overlay: 'custom-a', embed: 'matcha-glass', alerts: 'matcha-glass' }),
    locale: () => 'en',
    saveTheme: vi.fn((theme: ChatTheme) => {
      const index = themes.findIndex((item) => item.id === theme.id);
      if (index >= 0) themes[index] = theme;
      else themes.push(theme);
    }),
    overwriteTheme: vi.fn(),
    deleteTheme: vi.fn((id: string) =>
      themes.splice(
        themes.findIndex((theme) => theme.id === id),
        1,
      ),
    ),
    exportPackage: () => new Uint8Array(),
    importPackage: () => custom('x', 'X'),
    alerts: () => defaultAlertSettings(),
    setAlerts: vi.fn(),
    overlayLook: () => ({ color: '#000000', backgroundOpacity: 0, chatOpacity: 1 }),
    setOverlayLook: vi.fn(),
    renderPreview: async () => new Uint8Array([0xff, 0xd8, 0xff]),
    drafts: new DraftStore(),
    confirmations,
    showWindow: vi.fn(),
    newThemeId: () => `custom-new-${themes.length}`,
  };
  return { host, themes, confirmations };
}

let server: LocalServer | null = null;
afterEach(async () => {
  await server?.stop();
  server = null;
});

async function start(enabled = true) {
  const { host, themes, confirmations } = fakeHost();
  const viewerDir = mkdtempSync(join(tmpdir(), 'chatto-mcp-'));
  writeFileSync(join(viewerDir, 'index.html'), 'viewer');
  let port = 0;
  const endpoint: McpEndpoint = { enabled: () => enabled, token: () => TOKEN, port: () => port, host };
  server = new LocalServer({
    port: 0,
    viewerDir,
    hub: new ChatHub(),
    themeFor: () => PRESET_THEMES[0]!,
    mcp: (request, response) => void handleMcp(request, response, endpoint),
  });
  await server.start();
  port = server.port;
  return { host, themes, confirmations, port };
}

async function connect(port: number) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
  });
  await client.connect(transport);
  return client;
}

const textOf = (result: Awaited<ReturnType<Client['callTool']>>) =>
  JSON.parse((result.content as { type: string; text: string }[])[0]!.text);

describe('MCP endpoint (#33)', () => {
  it('refuses requests without the token, from web pages, with another Host, or while off', async () => {
    const { port } = await start();
    const call = (headers: Record<string, string>) =>
      fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: '{}',
      });
    expect((await call({})).status).toBe(401);
    expect((await call({ Authorization: `Bearer ${TOKEN}`, Origin: 'https://evil.example' })).status).toBe(403);
    // fetch cannot set Host; a DNS-rebinding page would reach Chatto under its own name.
    const rebound = await new Promise<number>((resolve) => {
      const request = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/mcp',
          method: 'POST',
          headers: { Host: `evil.example:${port}`, Authorization: `Bearer ${TOKEN}` },
        },
        (response) => resolve(response.statusCode ?? 0),
      );
      request.end('{}');
    });
    expect(rebound).toBe(403);
    await server!.stop();
    const off = await start(false);
    expect((await fetch(`http://127.0.0.1:${off.port}/mcp`, { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('lists tools and reference resources', async () => {
    const { port } = await start();
    const client = await connect(port);
    const tools = (await client.listTools()).tools.map((tool) => tool.name);
    expect(tools).toEqual(
      expect.arrayContaining([
        'list_themes',
        'create_draft',
        'update_draft',
        'preview_draft',
        'delete_themes',
        'search_shared_themes',
      ]),
    );
    // Never anything that switches what is on stream, reads chat or touches accounts.
    expect(tools.some((name) => /select|chat|account|sign|install/.test(name))).toBe(false);
    const resources = (await client.listResources()).resources.map((resource) => resource.uri);
    expect(resources).toContain('chatto://reference/theme-defaults');
    const guide = await client.readResource({ uri: 'chatto://reference/theme-guide' });
    expect(String((guide.contents[0] as { text: string }).text)).toContain('chatto-message');
    await client.close();
  });

  it('drafts, previews and saves a theme as a new one', async () => {
    const { port, host, themes } = await start();
    const client = await connect(port);
    const listed = textOf(await client.callTool({ name: 'list_themes', arguments: {} }));
    expect(listed.find((theme: { id: string }) => theme.id === 'custom-a')).toMatchObject({
      folder: 'Games',
      usedBy: ['overlay'],
    });

    const { draftId } = textOf(
      await client.callTool({ name: 'create_draft', arguments: { fromThemeId: 'matcha-glass' } }),
    );
    const update = textOf(
      await client.callTool({
        name: 'update_draft',
        arguments: {
          draftId,
          changes: [
            { path: 'font.size', value: 20 },
            { path: 'font.nope', value: 1 },
          ],
        },
      }),
    );
    expect(update).toMatchObject({ applied: 1 });
    expect(update.errors).toHaveLength(1);

    const preview = await client.callTool({ name: 'preview_draft', arguments: { draftId } });
    expect((preview.content as { type: string; mimeType: string }[])[0]).toMatchObject({
      type: 'image',
      mimeType: 'image/jpeg',
    });

    const saved = textOf(
      await client.callTool({ name: 'save_draft_as_new_theme', arguments: { draftId, name: 'Big' } }),
    );
    expect(themes.find((theme) => theme.id === saved.themeId)).toMatchObject({ name: 'Big', font: { size: 20 } });
    expect(host.drafts.list()).toEqual([]);
    await client.close();
  });

  it('deletes only what the streamer approves in Chatto', async () => {
    const { port, host, confirmations } = await start();
    const client = await connect(port);
    const pending = client.callTool({
      name: 'delete_themes',
      arguments: { themeIds: ['custom-a', 'custom-b', 'bubble'] },
    });
    await vi.waitFor(() => expect(confirmations.current()).not.toBeNull());
    expect(host.showWindow).toHaveBeenCalled();
    const question = confirmations.current()!;
    expect(question.question).toMatchObject({ kind: 'delete', themes: [{ id: 'custom-a' }, { id: 'custom-b' }] });
    confirmations.answer(question.id, { approved: true, themeIds: ['custom-b'] });
    expect(textOf(await pending)).toMatchObject({
      status: 'done',
      deleted: ['custom-b'],
      kept: ['custom-a'],
      unknown: ['bubble'],
    });
    await client.close();
  });

  it('keeps at most three questions waiting', async () => {
    const { port, confirmations } = await start();
    const client = await connect(port);
    const asks = [0, 1, 2].map(() => client.callTool({ name: 'delete_themes', arguments: { themeIds: ['custom-a'] } }));
    await vi.waitFor(() => expect(confirmations.waiting).toBe(3));
    const fourth = await client.callTool({ name: 'delete_themes', arguments: { themeIds: ['custom-b'] } });
    expect(fourth.isError).toBe(true);
    confirmations.declineAll();
    await Promise.all(asks);
    await client.close();
  });
});

describe('stdio bridge (#33)', () => {
  it('passes messages to Chatto using server.json, and says so when Chatto is not there', async () => {
    const { port } = await start();
    const userData = mkdtempSync(join(tmpdir(), 'chatto-bridge-'));
    const bridge = join(__dirname, '../../../resources/mcp-stdio.cjs');
    const run = (line: string) =>
      new Promise<string>((resolve) => {
        const child = spawn(process.execPath, [bridge], { env: { ...process.env, CHATTO_USER_DATA: userData } });
        let out = '';
        child.stdout.on('data', (chunk) => {
          out += chunk;
          if (out.includes('\n')) child.kill();
        });
        child.on('exit', () => resolve(out));
        child.stdin.write(`${line}\n`);
      });
    const initialize = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
    });

    const missing = JSON.parse(await run(initialize));
    expect(missing.error.message).toMatch(/not running/);

    writeFileSync(
      join(userData, 'server.json'),
      JSON.stringify({ app: 'chatto', port, mcp: { path: '/mcp', token: TOKEN } }),
    );
    const answer = JSON.parse(await run(initialize));
    expect(answer.result.serverInfo.name).toBe('chatto');
  }, 20_000);
});
