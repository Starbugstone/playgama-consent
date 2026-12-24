// The player's consent as a platform registered with IAB Europe states it, through the CMP API v2:
// https://github.com/InteractiveAdvertisingBureau/GDPR-Transparency-and-Consent-Framework/blob/master/TCFv2/IAB%20Tech%20Lab%20-%20CMP%20API%20v2.md
// Playgama documents that its SDK reads the same `__tcfapi`, so the platform must be on the page first. This package only
// reads the signal. It never writes one, and a game's own question never becomes one.
import type { Consent } from './protocol';
import { readTcString } from './tc-string';

export interface TcData {
  tcString?: unknown;
  gdprApplies?: unknown;
  isServiceSpecific?: unknown;
  cmpStatus?: unknown;
  eventStatus?: unknown;
  purpose?: { consents?: Record<number, unknown> };
}

export type TcfApi = (command: string, version: number, callback: (data: TcData | null, success: boolean) => void, parameter?: unknown) => unknown;

/** Store and read data on the device, choose ads with limited data, measure ads. Without any one of them, no ad. */
export const PURPOSES: readonly number[] = [1, 2, 7];

/** A string not renewed for this long is too old to rely on. Platforms normally ask again much sooner. */
export const STRING_LASTS_MS = 396 * 24 * 60 * 60 * 1000;

/** `none` when the data is not something to rely on: that is no yes, and not the player's no either. Every player is
 *  asked, wherever they are, so a platform that says GDPR does not apply is set up wrong. */
export function answerIn(tc: TcData, now: number): 'granted' | 'refused' | 'none' {
  if (tc.gdprApplies !== true || tc.isServiceSpecific !== true || tc.cmpStatus !== 'loaded') return 'none';
  const string = readTcString(tc.tcString);
  if (!string || !string.serviceSpecific) return 'none';
  const age = now - string.updated;
  if (age < 0 || age >= STRING_LASTS_MS) return 'none';
  return PURPOSES.every((p) => string.purposes.has(p) && tc.purpose?.consents?.[p] === true) ? 'granted' : 'refused';
}

export interface ConsentPlatform {
  readonly state: Consent;
  /** The state is what the player has just answered in the platform's own window, on this page; not one it remembers. */
  readonly answered: boolean;
  /** Called on every change, at any time. */
  onChange: () => void;
  /** Called once per page, after the player has said yes in the game. It asks the player if it holds no valid answer. */
  start(): void;
}

export interface TcfPlatformOptions {
  /** Runs the platform's own snippet, as its supplier gives it. The snippet must leave `window.__tcfapi` in place at once,
   *  as the CMP API requires. */
  readonly snippet: () => void;
  /**
   * The player's answer for Playgama itself; null when unknown. Playgama is not on the IAB vendor list, so a TC string
   * can't name it and the standard API has no call for it. It takes the platform's own call for vendors the site adds.
   * There is no default: without this answer, nothing is granted.
   */
  readonly playgama: (api: TcfApi) => Promise<boolean | null>;
  readonly now?: () => number;
}

export class TcfPlatform implements ConsentPlatform {
  answered = false;
  private said: Consent = 'pending';
  /** When the string behind a yes grows too old: that can happen while the page is open. */
  private until = 0;
  onChange: () => void = () => {};
  /** Counts what the platform said, so a slow answer about Playgama never outlives a newer one. */
  private heard = 0;

  constructor(private readonly options: TcfPlatformOptions) {}

  get state(): Consent {
    return this.said === 'granted' && this.now() >= this.until ? 'none' : this.said;
  }

  start(): void {
    try {
      this.options.snippet();
      const api = (window as { __tcfapi?: TcfApi }).__tcfapi;
      if (typeof api !== 'function') return this.become('none');
      api('addEventListener', 2, (tc, success) => this.hear(tc, success));
    } catch {
      this.become('none');
    }
  }

  private hear(tc: TcData | null, success: boolean): void {
    const turn = ++this.heard;
    this.answered = tc?.eventStatus === 'useractioncomplete';
    if (success !== true || typeof tc !== 'object' || tc === null) return this.become('none');
    if (tc.eventStatus === 'cmpuishown') return this.become('asking');
    if (tc.eventStatus !== 'tcloaded' && tc.eventStatus !== 'useractioncomplete') {
      // the first call may come while the platform still loads. After that, no status is no answer.
      return this.become(tc.cmpStatus === 'loading' || tc.cmpStatus === 'stub' ? 'pending' : 'none');
    }
    const answer = answerIn(tc, this.now());
    if (answer !== 'granted') return this.become(answer);
    // not granted until Playgama's own answer is in, and never on the strength of an earlier one
    this.become('pending');
    this.until = readTcString(tc.tcString)!.updated + STRING_LASTS_MS;
    void this.askAboutPlaygama().then((yes) => {
      if (turn === this.heard) this.become(yes === true ? 'granted' : yes === false ? 'refused' : 'none');
    });
  }

  private async askAboutPlaygama(): Promise<unknown> {
    try {
      return await this.options.playgama((...call) => (window as { __tcfapi?: TcfApi }).__tcfapi?.(...call));
    } catch {
      return null;
    }
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private become(state: Consent): void {
    this.said = state;
    this.onChange();
  }
}
