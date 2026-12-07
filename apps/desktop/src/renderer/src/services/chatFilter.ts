import { cleanLogin, type ChatFilterSettings } from '../../../shared/chatFilter';
import { api } from '../api';
import { runAction } from './run';

/** The global chat filter (#51). */
export const chatFilter = {
  set: (filter: ChatFilterSettings) => runAction('setChatFilter', api.setChatFilter(filter)),
  /** Adds one account to the hidden users, from a line in the chat log. */
  hideUser: (filter: ChatFilterSettings, login: string) => {
    const user = cleanLogin(login);
    if (!user || filter.hiddenUsers.includes(user)) return;
    chatFilter.set({ ...filter, hiddenUsers: [...filter.hiddenUsers, user] });
  },
};
