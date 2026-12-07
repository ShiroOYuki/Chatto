import type { McpConnection } from '../../../shared/ipc';
import { api } from '../api';
import { runAction } from './run';

/** MCP for local AI clients (#33). */
export const mcp = {
  setEnabled: (enabled: boolean) => runAction('setMcpEnabled', api.setMcpEnabled(enabled)),
  regenerateToken: () => runAction('regenerateMcpToken', api.regenerateMcpToken()),
  connection: (): Promise<McpConnection | null> => api.getMcpConnection(),
  answer: (id: string, approved: boolean, themeIds?: string[]) =>
    runAction('answerMcpQuestion', api.answerMcpQuestion(id, approved, themeIds)),
  discardDraft: (id: string) => runAction('discardMcpDraft', api.discardMcpDraft(id)),
};

/** A TOML basic string (its escapes are JSON's). */
const quoted = (value: string) => JSON.stringify(value);
/** A path for a Windows shell: double quotes, backslashes as they are. */
const shellQuoted = (value: string) => `"${value}"`;

/** `claude mcp add` for the stdio bridge; the token stays in Chatto. */
export function claudeCodeCommand(connection: McpConnection): string {
  const env = Object.entries(connection.env).map(([key, value]) =>
    /\s/.test(value) ? `-e "${key}=${value}"` : `-e ${key}=${value}`,
  );
  return [
    'claude mcp add chatto',
    ...env,
    '--',
    shellQuoted(connection.command),
    ...connection.args.map(shellQuoted),
  ].join(' ');
}

/** A `[mcp_servers.chatto]` table for Codex's config.toml, for the stdio bridge. */
export function codexConfig(connection: McpConnection): string {
  const env = Object.entries(connection.env)
    .map(([key, value]) => `${key} = ${quoted(value)}`)
    .join(', ');
  return [
    '[mcp_servers.chatto]',
    `command = ${quoted(connection.command)}`,
    `args = [${connection.args.map(quoted).join(', ')}]`,
    `env = { ${env} }`,
  ].join('\n');
}
