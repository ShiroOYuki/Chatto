import type { ChatMessage } from '@chatto/core';

/** Pinning a message to the stream (#52): rules shared by main and the control panel. */

/** Choices for how long a pin stays before it takes itself down; 0 keeps it until unpinned. */
export const PIN_DURATIONS = [0, 10, 15, 30, 60, 120] as const;

/** A whole number of seconds from 0 (never) to 10 minutes. */
export const normalizePinSeconds = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(600, Math.max(0, Math.round(value))) : 0;

/** A chat message sent from the control panel, checked before it goes on stream. */
export function isPinnableMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<ChatMessage>;
  return (
    typeof message.id === 'string' &&
    typeof message.platform === 'string' &&
    typeof message.channelId === 'string' &&
    typeof message.text === 'string' &&
    Array.isArray(message.fragments) &&
    Array.isArray(message.highlights) &&
    typeof message.author === 'object' &&
    message.author !== null &&
    typeof message.author.login === 'string' &&
    typeof message.author.displayName === 'string' &&
    Array.isArray(message.author.badges) &&
    Array.isArray(message.author.roles)
  );
}
