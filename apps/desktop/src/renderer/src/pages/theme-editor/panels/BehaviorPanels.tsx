import { NumberField, SelectRow } from '../fields';
import { useMessages } from '../../../i18n';
import { animationOptions, exitAnimationOptions } from '../options';
import type { PanelProps } from './shared';

export function MotionPanel({ draft, set }: PanelProps) {
  const { animation } = draft;
  const messages = useMessages().editorPanels;
  const m = messages.motion;
  return (
    <>
      <SelectRow
        label={m.enter}
        value={animation.enter}
        options={animationOptions(messages)}
        onChange={set('animation', 'enter')}
      />
      <NumberField
        label={m.duration}
        value={animation.duration}
        min={0}
        max={1500}
        step={10}
        unit="ms"
        onChange={set('animation', 'duration')}
      />
      <SelectRow
        label={m.exit}
        hint={m.exitHint}
        value={animation.exit}
        options={exitAnimationOptions(messages)}
        onChange={set('animation', 'exit')}
      />
    </>
  );
}

export function BehaviorPanel({ draft, set }: PanelProps) {
  const { options } = draft;
  const m = useMessages().editorPanels.behavior;
  return (
    <>
      <NumberField
        label={m.lifetime}
        hint={m.lifetimeHint}
        value={options.messageLifetime}
        min={0}
        max={300}
        unit="s"
        onChange={set('options', 'messageLifetime')}
      />
      <NumberField
        label={m.maxMessages}
        value={options.maxMessages}
        min={1}
        max={200}
        onChange={set('options', 'maxMessages')}
      />
      {/* Hiding bots and commands moved to the global chat filter (#51); themes keep the old fields unused. */}
      <p className="text-xs text-ink-faint">{m.filterMoved}</p>
    </>
  );
}
