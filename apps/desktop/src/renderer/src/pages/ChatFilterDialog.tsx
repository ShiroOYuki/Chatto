import { Bot } from 'lucide-react';
import {
  cleanLogin,
  KNOWN_BOTS,
  LINK_EXEMPTIONS,
  PREFIX_SUGGESTIONS,
  type ChatFilterSettings,
} from '../../../shared/chatFilter';
import { Button, Field, Modal, TagsField, Toggle } from '../components/kit';
import { useMessages } from '../i18n';
import { chatFilter } from '../services/chatFilter';

/**
 * The global chat filter (#51), opened from the chat page. Every change is saved at once and
 * applies to the desktop overlay, OBS and the alert overlay alike.
 */
export function ChatFilterDialog({
  open,
  onOpenChange,
  filter,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filter: ChatFilterSettings;
}) {
  const m = useMessages().chat.filter;
  const update = (patch: Partial<ChatFilterSettings>) => chatFilter.set({ ...filter, ...patch });
  const missingBots = KNOWN_BOTS.filter((bot) => !filter.hiddenUsers.includes(bot));

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={m.title} description={m.description} className="sm:max-w-xl">
      <div className="flex flex-col gap-5">
        <Field label={m.users} hint={m.usersHint}>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <TagsField
                value={filter.hiddenUsers}
                onChange={(hiddenUsers) => update({ hiddenUsers })}
                suggestions={KNOWN_BOTS}
                normalize={cleanLogin}
                placeholder={m.addUser}
              />
            </div>
            <Button
              className="h-9 shrink-0"
              disabled={missingBots.length === 0}
              onClick={() => update({ hiddenUsers: [...filter.hiddenUsers, ...missingBots] })}
            >
              <Bot /> {m.addBots}
            </Button>
          </div>
        </Field>

        <Field label={m.prefixes} hint={m.prefixesHint}>
          <TagsField
            value={filter.hiddenPrefixes}
            onChange={(hiddenPrefixes) => update({ hiddenPrefixes })}
            suggestions={PREFIX_SUGGESTIONS}
            placeholder={m.addPrefix}
          />
        </Field>

        <Field label={m.keywords} hint={m.keywordsHint}>
          <TagsField value={filter.keywords} onChange={(keywords) => update({ keywords })} placeholder={m.addKeyword} />
        </Field>

        <div className="flex flex-col gap-3 rounded-xl border border-line p-3">
          <label className="flex items-center justify-between gap-3">
            <span>
              <span className="block text-sm font-medium">{m.links}</span>
              <span className="block text-xs text-ink-faint">{m.linksHint}</span>
            </span>
            <Toggle checked={filter.hideLinks} onChange={(hideLinks) => update({ hideLinks })} label={m.links} />
          </label>
          {filter.hideLinks ? (
            <div role="group" aria-label={m.exempt} className="flex flex-col gap-2 border-t border-line pt-3">
              <p className="text-xs font-medium text-ink-soft">{m.exempt}</p>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {LINK_EXEMPTIONS.map((role) => (
                  <label key={role} className="flex items-center gap-2 text-sm">
                    <Toggle
                      checked={filter.linkExempt.includes(role)}
                      onChange={(on) =>
                        update({
                          linkExempt: on
                            ? LINK_EXEMPTIONS.filter((item) => item === role || filter.linkExempt.includes(item))
                            : filter.linkExempt.filter((item) => item !== role),
                        })
                      }
                      label={m.exemptRoles[role]}
                    />
                    {m.exemptRoles[role]}
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <p className="text-xs text-ink-faint">{m.notices}</p>
      </div>
    </Modal>
  );
}
