import type { EmoteServiceSettings } from '../../../shared/thirdPartyEmotes';
import { api } from '../api';
import { runAction } from './run';

/** Third-party emote services (#50). */
export const emotes = {
  setServices: (services: EmoteServiceSettings) => runAction('setEmoteServices', api.setEmoteServices(services)),
};
