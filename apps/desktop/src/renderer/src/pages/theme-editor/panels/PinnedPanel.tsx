import { pinnedStyleOf } from '@chatto/chat-ui';
import { PINNED_POSITIONS, type PinnedStyle } from '@chatto/core';
import { useMessages } from '../../../i18n';
import { BoxEditor, NumberField, SelectRow } from '../fields';
import { PanelIntro, SubHeading, type PanelProps } from './shared';

/** The message the streamer pins to the stream (#52). Editing it writes `pinned` into the theme. */
export function PinnedPanel({ draft, set }: PanelProps) {
  const m = useMessages().editorPanels.pinned;
  const pinned = pinnedStyleOf(draft);
  const update = (patch: Partial<PinnedStyle>) => set('pinned')({ ...pinned, ...patch });
  return (
    <>
      <PanelIntro>{m.intro}</PanelIntro>
      <SelectRow
        label={m.position}
        value={pinned.position}
        options={PINNED_POSITIONS.map((value) => ({ value, label: m.positions[value] }))}
        onChange={(position) => update({ position })}
      />
      <NumberField
        label={m.scale}
        value={pinned.scale}
        min={0.5}
        max={4}
        step={0.05}
        onChange={(scale) => update({ scale })}
      />
      <SubHeading>{m.box}</SubHeading>
      <BoxEditor value={pinned.box} onChange={(box) => update({ box })} />
    </>
  );
}
