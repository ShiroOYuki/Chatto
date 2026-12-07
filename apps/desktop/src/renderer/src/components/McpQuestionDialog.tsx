import { useEffect, useState } from 'react';
import type { AppState, McpQuestionView } from '../../../shared/ipc';
import { useMessages } from '../i18n';
import { mcp } from '../services/mcp';
import { Badge, Button, Modal, Toggle } from './kit';
import { StaticThemePreview } from './ThemePreview';

/**
 * A question Chatto asks the streamer before an AI client deletes or overwrites themes (#33).
 * The AI's tool waits for this answer; closing the dialog declines.
 */
export function McpQuestionDialog({ state }: { state: AppState }) {
  const question = state.mcp.question;
  if (!question) return null;
  return <Question key={question.id} id={question.id} question={question.question} />;
}

function Question({ id, question }: { id: string; question: McpQuestionView }) {
  const m = useMessages().mcp;
  const [ticked, setTicked] = useState<string[]>(
    question.kind === 'delete' ? question.themes.map((theme) => theme.id) : [],
  );
  const [open, setOpen] = useState(true);
  // A new question takes a moment to accept: a double click meant for the last one must not
  // land on the next (an AI can queue a harmless question before a real one).
  const [settling, setSettling] = useState(true);
  useEffect(() => {
    setOpen(true);
    setSettling(true);
    const timer = setTimeout(() => setSettling(false), 1000);
    return () => clearTimeout(timer);
  }, [id]);

  const answer = (approved: boolean) => {
    setOpen(false);
    mcp.answer(id, approved, question.kind === 'delete' ? ticked : undefined);
  };

  const title = question.kind === 'delete' ? m.deleteTitle(question.themes.length) : m.overwriteTitle(question.name);
  const description = question.kind === 'delete' ? m.deleteDescription : m.overwriteDescription;
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) answer(false);
      }}
      title={title}
      description={description}
      className={question.kind === 'overwrite' ? 'sm:max-w-3xl' : 'sm:max-w-md'}
    >
      {question.kind === 'delete' ? (
        <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {question.themes.map((theme) => (
            <li key={theme.id}>
              <label className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-tile-muted">
                <span className="min-w-0">
                  <span className="block truncate text-sm">{theme.name}</span>
                  {/* Where it is and what uses it: the AI may have renamed it. */}
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    <Badge>{theme.folder ?? m.unfiled}</Badge>
                    {theme.usedBy.map((target) => (
                      <Badge key={target} tone="danger">
                        {m.usedBy[target]}
                      </Badge>
                    ))}
                    {theme.fromSharing ? <Badge tone="matcha">{m.fromSharing}</Badge> : null}
                  </span>
                </span>
                <Toggle
                  checked={ticked.includes(theme.id)}
                  onChange={(on) =>
                    setTicked((current) => (on ? [...current, theme.id] : current.filter((item) => item !== theme.id)))
                  }
                  label={theme.name}
                />
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              [m.before, question.before],
              [m.after, question.after],
            ] as const
          ).map(([label, theme]) => (
            <figure key={label} className="flex min-w-0 flex-col gap-1.5">
              <figcaption className="text-xs font-medium text-ink-soft">{label}</figcaption>
              <div className="h-72 overflow-hidden rounded-xl">
                <StaticThemePreview theme={theme} />
              </div>
            </figure>
          ))}
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => answer(false)}>
          {m.decline}
        </Button>
        <Button
          variant={question.kind === 'delete' ? 'danger' : 'primary'}
          disabled={settling || (question.kind === 'delete' && ticked.length === 0)}
          onClick={() => answer(true)}
        >
          {question.kind === 'delete' ? m.deleteConfirm : m.overwriteConfirm}
        </Button>
      </div>
    </Modal>
  );
}
