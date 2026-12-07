import type { ChatEvent, ChatMessage } from '@chatto/core';

export { isPinnableMessage, normalizePinSeconds, PIN_DURATIONS } from '../shared/pin';

/**
 * The one message pinned to the stream (#52). Pinning another replaces it; it comes down when
 * unpinned, when its time is up, or at once when the message, its author's messages or the
 * whole chat is removed by moderation (removed messages never linger on stream).
 */
export class Pinboard {
  #message: ChatMessage | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly onChange: (message: ChatMessage | null) => void) {}

  get message(): ChatMessage | null {
    return this.#message;
  }

  pin(message: ChatMessage, seconds = 0): void {
    this.#cancelTimer();
    this.#message = message;
    if (seconds > 0) this.#timer = setTimeout(() => this.unpin(), seconds * 1000);
    this.onChange(message);
  }

  unpin(): void {
    this.#cancelTimer();
    if (!this.#message) return;
    this.#message = null;
    this.onChange(null);
  }

  /** Takes the pin down when moderation removes it. */
  observe(event: ChatEvent): void {
    const message = this.#message;
    if (!message || !('platform' in event) || event.platform !== message.platform) return;
    const sameChannel = event.channelId === message.channelId;
    if (
      (event.type === 'chat-cleared' && sameChannel) ||
      (event.type === 'message-deleted' && event.messageId === message.id) ||
      (event.type === 'user-cleared' && sameChannel && event.userId === message.author.id)
    ) {
      this.unpin();
    }
  }

  #cancelTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }
}
