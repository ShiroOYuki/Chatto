import { randomUUID } from 'node:crypto';

/**
 * Questions Chatto asks the streamer itself before an AI client may delete or overwrite themes
 * (#33). The tool does not act on its own: Chatto shows a dialog and acts on the answer, so the
 * check never depends on the AI following its instructions. Questions wait in line, one dialog
 * at a time; an answer that arrives after the tool stopped waiting still takes effect, and the
 * AI can read it later by id.
 */
export type ConfirmStatus<R> =
  { status: 'pending' } | { status: 'done'; result: R } | { status: 'declined' } | { status: 'unknown' };

interface Entry<Q, A, R> {
  id: string;
  question: Q;
  run: (answer: A) => R;
  settle: (state: ConfirmStatus<R>) => void;
}

/** How many finished questions are remembered for `status()`. */
const KEEP_RESULTS = 50;

export class Confirmations<Q, A extends { approved: boolean }, R> {
  #queue: Entry<Q, A, R>[] = [];
  #finished = new Map<string, ConfirmStatus<R>>();

  constructor(private readonly onChange: () => void = () => undefined) {}

  /** Questions waiting for an answer, the one on screen included. */
  get waiting(): number {
    return this.#queue.length;
  }

  /** The question on screen now, if any. */
  current(): { id: string; question: Q } | null {
    const head = this.#queue[0];
    return head ? { id: head.id, question: head.question } : null;
  }

  /**
   * Queues a question. Resolves with the outcome, or with `pending` after `waitMs` while the
   * streamer has not answered yet (the question stays on screen).
   */
  ask(question: Q, run: (answer: A) => R, waitMs: number): { id: string; outcome: Promise<ConfirmStatus<R>> } {
    const id = randomUUID();
    let settle!: (state: ConfirmStatus<R>) => void;
    const settled = new Promise<ConfirmStatus<R>>((resolve) => (settle = resolve));
    this.#queue.push({ id, question, run, settle });
    this.onChange();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<ConfirmStatus<R>>((resolve) => {
      timer = setTimeout(() => resolve({ status: 'pending' }), waitMs);
    });
    const outcome = Promise.race([settled, timeout]).finally(() => clearTimeout(timer));
    return { id, outcome };
  }

  /** The streamer answered in Chatto; runs the action when approved. */
  answer(id: string, answer: A): void {
    const index = this.#queue.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const [entry] = this.#queue.splice(index, 1);
    let state: ConfirmStatus<R>;
    try {
      state = answer.approved ? { status: 'done', result: entry!.run(answer) } : { status: 'declined' };
    } catch (error) {
      state = { status: 'done', result: { error: String(error) } as R };
    }
    this.#remember(id, state);
    entry!.settle(state);
    this.onChange();
  }

  status(id: string): ConfirmStatus<R> {
    if (this.#queue.some((entry) => entry.id === id)) return { status: 'pending' };
    return this.#finished.get(id) ?? { status: 'unknown' };
  }

  /** MCP turned off: every open question is declined. */
  declineAll(): void {
    for (const entry of this.#queue.splice(0)) {
      this.#remember(entry.id, { status: 'declined' });
      entry.settle({ status: 'declined' });
    }
    this.onChange();
  }

  #remember(id: string, state: ConfirmStatus<R>): void {
    this.#finished.set(id, state);
    if (this.#finished.size > KEEP_RESULTS) this.#finished.delete(this.#finished.keys().next().value!);
  }
}
