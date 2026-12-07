import { Smile } from 'lucide-react';
import type { AppState } from '../../../shared/ipc';
import { EMOTE_SERVICES } from '../../../shared/thirdPartyEmotes';
import { Tile, Toggle } from '../components/kit';
import { useMessages } from '../i18n';
import { emotes } from '../services/emotes';

const SERVICE_NAMES = { '7tv': '7TV', bttv: 'BetterTTV', ffz: 'FrankerFaceZ' } as const;

/** Settings › General: which third-party emote services to show (#50). */
export function EmotesTile({ state }: { state: AppState }) {
  const m = useMessages().settings.emotes;
  const { services, counts } = state.emotes;
  return (
    <Tile title={m.title} icon={<Smile />}>
      <p className="text-xs text-ink-faint">{m.hint}</p>
      <div className="mt-1">
        {EMOTE_SERVICES.map((service) => {
          const count = counts[service];
          return (
            <label
              key={service}
              className="flex items-center justify-between gap-6 border-b border-line py-3 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium">{SERVICE_NAMES[service]}</span>
                {services[service] && count !== undefined ? (
                  <span className="block text-xs text-ink-faint">{m.loaded(count)}</span>
                ) : null}
              </span>
              <Toggle
                checked={services[service]}
                onChange={(on) => emotes.setServices({ ...services, [service]: on })}
                label={SERVICE_NAMES[service]}
              />
            </label>
          );
        })}
      </div>
    </Tile>
  );
}
