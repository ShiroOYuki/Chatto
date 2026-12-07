import { Bot, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppState, McpConnection } from '../../../shared/ipc';
import { Button, CopyField, Tile, Toggle } from '../components/kit';
import { useMessages } from '../i18n';
import { claudeCodeCommand, codexConfig, mcp } from '../services/mcp';

/** Settings › Advanced: MCP for local AI clients (#33), off until the streamer turns it on. */
export function McpTile({ state }: { state: AppState }) {
  const m = useMessages().mcp;
  const { enabled } = state.mcp;
  const [connection, setConnection] = useState<McpConnection | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    void mcp.connection().then((next) => current && setConnection(next));
    return () => {
      current = false;
    };
  }, [enabled, version]);

  return (
    <Tile title={m.title} icon={<Bot />}>
      <p className="text-xs text-ink-faint">{m.hint}</p>
      <label className="mt-3 flex items-center justify-between gap-6 border-b border-line pb-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium">{m.enable}</span>
          <span className="block text-xs text-ink-faint">{m.enableHint}</span>
        </span>
        <Toggle checked={enabled} onChange={(on) => mcp.setEnabled(on)} label={m.enable} />
      </label>
      {enabled && connection ? (
        <div className="mt-3 flex flex-col gap-4">
          <section aria-label={m.claudeCode} className="flex flex-col gap-1.5">
            <p className="text-xs text-ink-faint">{m.claudeCodeHint}</p>
            <CopyField label={m.claudeCode} value={claudeCodeCommand(connection)} />
          </section>
          <section aria-label={m.codex} className="flex flex-col gap-1.5">
            <p className="text-xs text-ink-faint">{m.codexHint}</p>
            <CopyField label={m.codex} value={codexConfig(connection)} />
          </section>
          <section aria-label={m.http} className="flex flex-col gap-1.5">
            <p className="text-sm font-medium">{m.http}</p>
            <p className="text-xs text-ink-faint">{m.httpHint}</p>
            <CopyField label={m.url} value={connection.url} />
            <CopyField label={m.token} value={connection.token} />
            <div className="flex items-center gap-3">
              <Button
                size="sm"
                onClick={async () => {
                  await mcp.regenerateToken();
                  setVersion((count) => count + 1);
                }}
              >
                <RefreshCw /> {m.regenerate}
              </Button>
              <span className="text-xs text-ink-faint">{m.regenerateHint}</span>
            </div>
          </section>
        </div>
      ) : null}
    </Tile>
  );
}
