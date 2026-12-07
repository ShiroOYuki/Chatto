import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tokenMatches } from '../server-info';
import { createMcpServer, type McpHost } from './server';

/** MCP requests are small JSON-RPC messages; a draft with images stays well under this. */
const MAX_BODY = 4 * 1024 * 1024;

export interface McpEndpoint {
  enabled(): boolean;
  token(): string;
  /** The local server's port, for checking the Host header. */
  port(): number;
  host: McpHost;
}

/**
 * `POST /mcp` on the local server (#33): MCP over Streamable HTTP, stateless, JSON answers.
 * Off unless the streamer turned it on. Every request needs the MCP token; a request with an
 * Origin header (a web page) or a Host other than this machine's loopback (DNS rebinding) is
 * refused, so only local programs the streamer configured can call the tools.
 */
export async function handleMcp(request: IncomingMessage, response: ServerResponse, endpoint: McpEndpoint): Promise<void> {
  const refuse = (status: number, message: string): void => {
    response
      .writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message }, id: null }));
  };
  if (!endpoint.enabled()) return refuse(404, 'MCP is off in Chatto (Settings › Advanced).');
  if (request.headers.origin !== undefined) return refuse(403, 'Requests from web pages are not allowed.');
  const port = endpoint.port();
  if (request.headers.host !== `127.0.0.1:${port}` && request.headers.host !== `localhost:${port}`) {
    return refuse(403, 'Unexpected Host.');
  }
  if (!tokenMatches(request.headers.authorization, endpoint.token())) return refuse(401, 'Wrong or missing token.');
  if (request.method !== 'POST') return refuse(405, 'Only POST: this server keeps no sessions.');

  let body: unknown;
  try {
    body = await readBody(request);
  } catch {
    return refuse(400, 'The request is not JSON, or too large.');
  }
  const server = createMcpServer(endpoint.host);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(request, response, body);
}

function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
  });
}
