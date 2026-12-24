// The player's answer to the game's own question: do they want ads at all? It is a preference, not consent. A no ends the
// matter; a yes only lets the ad host be contacted, where the consent platform asks for real.

export type Choice = 'granted' | 'denied';

export interface Answer {
  readonly choice: Choice;
  readonly at: number;
  /** Different for every answer, so that one yes can be told from a later one, whichever tab it came from. */
  readonly id: string;
}

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PreferenceOptions {
  /** Such as `window.localStorage`, or null when the browser blocks it: the answer then lasts for this page. */
  readonly storage: KeyValueStore | null;
  readonly key: string;
  /** Raise when the notice changes what players agree to: every older answer stops counting. */
  readonly notice: number;
  /** How long each answer lasts. `Infinity` never asks again. */
  readonly lastsMs: Readonly<Record<Choice, number>>;
  readonly now?: () => number;
}

interface Kept extends Answer {
  readonly notice: number;
  /** A yes was given at some point, and the ad host has not been cleared since. */
  readonly leftovers: boolean;
}

export class StoredPreference {
  /** An answer that could not be stored: it lasts until the page closes. */
  private unstored: Kept | null = null;
  /** This page has known of something left on the ad host, and it has not been cleared since. A storage that can no longer be
   *  read does not undo that. */
  private remains = false;

  constructor(private readonly options: PreferenceOptions) {}

  /** The answer in force, read afresh each time so that another tab counts. Null: not asked, or no longer valid. */
  get answer(): Answer | null {
    const kept = this.kept();
    if (!kept || kept.notice !== this.options.notice) return null;
    const age = this.now() - kept.at;
    return age >= 0 && age < this.options.lastsMs[kept.choice] ? { choice: kept.choice, at: kept.at, id: kept.id } : null;
  }

  /** The id of the yes in force, or null. This is what `BreakFrame` asks for. */
  readonly yes = (): string | null => {
    const { answer } = this;
    if (answer?.choice !== 'granted') return null;
    this.remains = true; // whoever gets this id may put something on the ad host
    return answer.id;
  };

  /** The ad host may still hold something from an earlier yes: call `BreakFrame.forget`, then `cleared`. */
  get leftovers(): boolean {
    return this.yes() === null && this.remains; // in this order: the first one looks
  }

  cleared(): void {
    if (!this.leftovers) return;
    const kept = this.kept();
    if (kept?.choice === 'denied') this.keep({ ...kept, leftovers: false });
    else {
      // a yes that has ended goes with its traces, so that a tab with an older notice does not use it
      this.unstored = kept && { ...kept, leftovers: false };
      this.remove();
    }
    this.remains = false;
  }

  /** False when the answer could not be stored, also if the browser said nothing of it. It still counts until the page
   *  closes, and an older yes is removed if the browser allows it. */
  choose(choice: Choice): boolean {
    // any yes on record, also one that means nothing to this page: another tab may have used it
    const before = this.stored();
    this.remains ||= choice === 'granted' || before?.choice === 'granted' || before?.leftovers === true;
    return this.keep({ choice, at: this.now(), id: newId(), notice: this.options.notice, leftovers: this.remains });
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private keep(kept: Kept): boolean {
    const { storage, key } = this.options;
    this.unstored = kept;
    if (!storage) return false;
    const text = JSON.stringify(kept);
    try {
      storage.setItem(key, text);
      if (storage.getItem(key) === text) { // a browser may drop a write and say nothing
        this.unstored = null;
        return true;
      }
    } catch {
      /* full or blocked */
    }
    // an older yes must not come back after a refusal; an older refusal may stay for a newer one
    if (kept.choice === 'granted' || this.stored()?.choice !== 'denied') this.remove();
    return false;
  }

  private remove(): void {
    try {
      this.options.storage?.removeItem(this.options.key);
    } catch {
      /* blocked: nothing can be read back either */
    }
  }

  private kept(): Kept | null {
    const { unstored } = this;
    if (unstored?.choice === 'denied') return unstored;
    const stored = this.stored();
    // a yes of this page gives way for good to any no, and to a newer yes. An older yes that the storage would not let go of
    // is neither.
    if (unstored && (!stored || (stored.choice === 'granted' && stored.at <= unstored.at))) return unstored;
    this.unstored = null;
    this.remains ||= stored?.leftovers === true;
    return stored;
  }

  private stored(): Kept | null {
    try {
      const v: unknown = JSON.parse(this.options.storage?.getItem(this.options.key) ?? 'null');
      if (typeof v !== 'object' || v === null) return null;
      const { choice, at, id, notice, leftovers } = v as Record<string, unknown>;
      if ((choice !== 'granted' && choice !== 'denied') || typeof at !== 'number' || typeof id !== 'string' || !id) return null;
      return typeof notice === 'number' ? { choice, at, id, notice, leftovers: leftovers === true } : null;
    } catch {
      return null;
    }
  }
}

export const newId = (): string => Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join('');
