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
  /** How long each answer lasts. There is no `Infinity`: every answer is asked again some day. */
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

  /** Throws when the notice has a gap: nobody is asked with half the facts. */
  constructor(private readonly options: ChoiceOptions) {
    const { notice, language, lastsMs } = options;
    const gaps = gapsIn(notice);
    if (gaps.length) throw new Error(`The notice is incomplete: ${gaps.join(', ')}`);
    if (!Object.hasOwn(notice.texts, language)) throw new Error(`The notice has no ${language} text`);
    if (![lastsMs.granted, lastsMs.refused].every((ms) => Number.isFinite(ms) && ms > 0)) throw new Error('Every answer needs an end');
  }

  get state(): Consent {
    return this.kept && !this.lasts(this.kept) ? 'none' : this.said;
  }

  /** The answer in force, or null. */
  get record(): ChoiceRecord | null {
    return this.kept && this.state === this.kept.choice ? this.kept : null;
  }

  start(): void {
    void this.run().catch(() => this.become('none', null));
  }

  private async run(): Promise<void> {
    const { notice, language } = this.options;
    const digest = await noticeDigest(notice);
    const old = this.read(digest);
    if (old) return this.become(old.choice, old);
    this.become('asking', null);
    const accepted = await askInWindow(notice, language);
    const record: ChoiceRecord = {
      choice: notice.purposes.every((id) => accepted.includes(id)) ? 'granted' : 'refused',
      accepted: notice.purposes.filter((id) => accepted.includes(id)),
      at: this.now(), version: notice.version, digest, language, release: VERSION,
    };
    this.answered = true;
    // a yes that leaves no record cannot be shown later, so it is not one
    this.become(this.write(record) || record.choice === 'refused' ? record.choice : 'none', record);
  }

  /** A record that is damaged, too old, from the future or about another text is none, and the player is asked again. */
  private read(digest: string): ChoiceRecord | null {
    let record: ChoiceRecord | null;
    try {
      record = JSON.parse(window.localStorage.getItem(CHOICE_KEY) ?? 'null') as ChoiceRecord | null;
    } catch {
      return null;
    }
    if (typeof record !== 'object' || record === null || record.digest !== digest || !Array.isArray(record.accepted)) return null;
    const all = this.options.notice.purposes.every((id) => record.accepted.includes(id));
    return record.choice === (all ? 'granted' : 'refused') && this.lasts(record) ? record : null;
  }

  private write(record: ChoiceRecord): boolean {
    try {
      const text = JSON.stringify(record);
      window.localStorage.setItem(CHOICE_KEY, text);
      return window.localStorage.getItem(CHOICE_KEY) === text;
    } catch {
      return false;
    }
  }

  private lasts({ at, choice }: ChoiceRecord): boolean {
    const age = this.now() - at;
    return age >= 0 && age < this.options.lastsMs[choice];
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
