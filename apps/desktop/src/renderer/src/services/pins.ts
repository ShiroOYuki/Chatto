import type { ChatMessage } from '@chatto/core';
import { api } from '../api';
import { runAction } from './run';

export { PIN_DURATIONS } from '../../../shared/pin';

/** A message pinned large on the desktop overlay and OBS (#52); the pinned one shows in `state.pin`. */
export const pins = {
  pin: (message: ChatMessage) => runAction('pinMessage', api.pinMessage(message)),
  unpin: () => runAction('unpinMessage', api.unpinMessage()),
  setSeconds: (seconds: number) => runAction('setPinSeconds', api.setPinSeconds(seconds)),
};
