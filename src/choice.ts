// Our own informed choice, for the ad host: the publisher's notice, a yes or a no, and a dated record of it in this browser.
// It is not a certified platform. It offers no IAB interface, makes no consent string and tells no ad service anything, so it
// only suits a source that documents how it works without them (`AdSource.accepts`).
import { askInWindow } from './choice-window';
import { gapsIn, noticeDigest, type Notice } from './notice';
import type { ConsentPlatform } from './platform';
import type { Consent } from './protocol';
import { VERSION } from './version';

export { gapsIn, noticeDigest, type Notice, type NoticeText, type Party, type Recipient } from './notice';

/** What the player answered, when, and to which text. It says nothing about who they are. */
export interface ChoiceRecord {
  /** `refused` also when only some purposes were accepted: an ad needs them all. */
  readonly choice: 'granted' | 'refused';
  /** The ids of the purposes accepted. */
  readonly accepted: readonly string[];
  readonly at: number;
  /** When it ends. A longer `lastsMs` later does not bring it back; a shorter one ends it sooner. */
  readonly until: number;
  /** The notice: its name, its `noticeDigest`, and the language shown. */
  readonly version: string;
  readonly digest: string;
  readonly language: string;
  /** The release of this package that drew the window. */
  readonly release: string;
}

export interface ChoiceOptions {
  readonly notice: Notice;
  /** One of the languages in `notice.texts`. */
  readonly language: string;
  /** How long each answer lasts. There is no `Infinity`: every answer is asked again some day. Whole
   *  milliseconds. */
  readonly lastsMs: Readonly<Record<ChoiceRecord['choice'], number>>;
  readonly now?: () => number;
}

export const CHOICE_KEY = 'playgama-consent-choice';

export class ChoicePlatform implements ConsentPlatform {
  readonly signal = 'own';
  answered = false;
  onChange: () => void = () => {};
  private said: Consent = 'pending';
  private kept: ChoiceRecord | null = null;
  /** A copy, so that what is shown is what the digest describes. */
  private readonly options: ChoiceOptions;

  /** Throws when the notice has a gap: nobody is asked with half the facts. */
  constructor(options: ChoiceOptions) {
    const { notice, language, lastsMs } = (this.options = { ...options, notice: structuredClone(options.notice), lastsMs: { ...options.lastsMs } });
    const gaps = gapsIn(notice);
    if (gaps.length) throw new Error(`The notice is incomplete: ${gaps.join(', ')}`);
    if (!Object.hasOwn(notice.texts, language)) throw new Error(`The notice has no ${language} text`);
    if (![lastsMs.granted, lastsMs.refused].every((ms) => Number.isInteger(ms) && ms > 0)) throw new Error('Every answer needs an end');
  }

  get state(): Consent {
    this.look();
    return this.said;
  }

  /** The answer in force, or null. */
  get record(): ChoiceRecord | null {
    this.look();
    return this.kept;
  }

  start(): void {
    void this.run().catch(() => this.become('none', null));
  }

  private async run(): Promise<void> {
    const { notice, language, lastsMs } = this.options;
    const digest = await noticeDigest(notice);
    const old = this.read(digest);
    if (old) return this.become(old.choice, old);
    this.drop();
    this.become('asking', null);
    const accepted = await askInWindow(notice, language);
    const choice = notice.purposes.every((id) => accepted.includes(id)) ? 'granted' : 'refused';
    const at = this.now();
    const record: ChoiceRecord = {
      choice, accepted: notice.purposes.filter((id) => accepted.includes(id)),
      at, until: at + lastsMs[choice], version: notice.version, digest, language, release: VERSION,
    };
    this.answered = true;
    try {
      window.localStorage.setItem(CHOICE_KEY, JSON.stringify(record));
    } catch {
      /* full or blocked: then a yes does not stand */
    }
    this.become(choice, record);
  }

  /** A record that is damaged, too old, from the future or about another text is none, and the player is asked again. */
  private read(digest: string): ChoiceRecord | null {
    const { notice } = this.options;
    let found: Partial<Record<keyof ChoiceRecord, unknown>> | null;
    try {
      found = JSON.parse(stored() ?? 'null') as typeof found;
    } catch {
      return null;
    }
    if (typeof found !== 'object' || found === null) return null;
    const { choice, accepted, at, until, version, language, release } = found;
    if (found.digest !== digest || version !== notice.version || !Array.isArray(accepted)) return null;
    if (typeof language !== 'string' || !Object.hasOwn(notice.texts, language)) return null;
    if (typeof release !== 'string' || !/^\d+\.\d+\.\d+$/.test(release)) return null;
    if (typeof at !== 'number' || typeof until !== 'number' || !Number.isInteger(at) || !Number.isInteger(until)) return null;
    // exactly as this class writes them: known purposes, once each, in the notice's order
    const known = notice.purposes.filter((id) => accepted.includes(id));
    if (known.length !== accepted.length || known.some((id, i) => id !== accepted[i])) return null;
    const meant = known.length === notice.purposes.length ? 'granted' : 'refused';
    if (choice !== meant) return null;
    const record: ChoiceRecord = { choice: meant, accepted: known, at, until, version: notice.version, digest, language, release };
    return this.stands(record) ? record : null;
  }

  /** An answer that has reached its end, or is no longer what this browser holds, has done so for good. */
  private look(): void {
    if (!this.kept || this.stands(this.kept)) return;
    if (stored() === JSON.stringify(this.kept)) this.drop();
    this.kept = null;
    this.said = 'none';
  }

  /** One that no longer counts goes at once, so that no later change of the limits or the notice brings it back. */
  private drop(): void {
    try {
      window.localStorage.removeItem(CHOICE_KEY);
    } catch {
      /* blocked: nothing is held */
    }
  }

  /** In time and, for a yes, still what this browser holds: another tab may have cleared it, or have a newer answer. */
  private stands(record: ChoiceRecord): boolean {
    const now = this.now();
    if (now < record.at || now >= Math.min(record.until, record.at + this.options.lastsMs[record.choice])) return false;
    return record.choice === 'refused' || stored() === JSON.stringify(record);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private become(state: Consent, kept: ChoiceRecord | null): void {
    this.said = state;
    this.kept = kept;
    this.onChange();
  }
}

function stored(): string | null {
  try {
    return window.localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}
