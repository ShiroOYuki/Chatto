#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Chatto MCP over stdio (#33): a small bridge for MCP clients that start a command (Claude Code,
// Codex). It reads Chatto's server.json to find the running app and its MCP token, and passes
// each JSON-RPC message to Chatto's local /mcp endpoint. Runs with Chatto's own executable:
//   ELECTRON_RUN_AS_NODE=1 Chatto.exe <this file>
// No dependencies: plain Node built-ins only.
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const http = require('node:http');
const readline = require('node:readline');

const NOT_RUNNING =
  'Chatto is not running, or MCP is off. Open Chatto and turn on MCP in Settings › Advanced. / ' +
  'Chatto 沒有在執行，或 MCP 沒有開啟：請開啟 Chatto，並在「設定 › 進階」開啟 MCP。';

function serverInfoPath() {
  const base = process.env.CHATTO_USER_DATA || join(process.env.APPDATA || '', '@chatto', 'desktop');
  return join(base, 'server.json');
}

/** Read on every message: Chatto may have restarted on another port, or MCP was turned off. */
function readServerInfo() {
  try {
    const info = JSON.parse(readFileSync(serverInfoPath(), 'utf8'));
    if (info.app !== 'chatto' || !info.mcp || !info.mcp.token || !Number.isInteger(info.port)) return null;
    // Left behind by a Chatto that crashed: another program may hold the port now.
    if (Number.isInteger(info.pid) && !isRunning(info.pid)) return null;
    return { port: info.port, path: info.mcp.path || '/mcp', token: info.mcp.token };
  } catch {
    return null;
  }
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function errorFor(message, text) {
  if (message && message.id !== undefined && message.id !== null) {
    write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: text } });
  }
}

function forward(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  const info = readServerInfo();
  if (!info) return errorFor(message, NOT_RUNNING);
  const body = Buffer.from(line, 'utf8');
  const request = http.request(
    {
      host: '127.0.0.1',
      port: info.port,
      path: info.path,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${info.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'Content-Length': body.length,
      },
    },
    (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return; // 202 for notifications
        const type = String(response.headers['content-type'] || '');
        const payloads = type.includes('text/event-stream')
          ? text
              .split('\n')
              .filter((row) => row.startsWith('data:'))
              .map((row) => row.slice(5).trim())
          : [text];
        for (const payload of payloads) {
          try {
            const parsed = JSON.parse(payload);
            for (const item of Array.isArray(parsed) ? parsed : [parsed]) write(item);
          } catch {
            errorFor(message, `Chatto answered with HTTP ${response.statusCode}.`);
          }
        }
      });
    },
  );
  request.on('error', () => errorFor(message, NOT_RUNNING));
  request.end(body);
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line) => {
  if (line.trim()) forward(line);
});
