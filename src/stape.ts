// Stape's consent platform, number 506 in IAB Europe's register, together with a separate consent for Playgama, which no IAB
// platform can name because it is not on the vendor list. Playgama is asked about first, in a window of our own: a no there
// never loads anything from Stape. Neither answer is ever passed off as the other, and nothing here writes a signal.
// Stape's side: https://stape.io/helpdesk/documentation/stape-cmp-javascript-api
import type { ConsentPlatform } from './platform';
import type { Consent } from './protocol';
import { readTcString } from './tc-string';
import { PURPOSES, STRING_LASTS_MS, answerIn, type TcData, type TcfApi } from './tcf';

export const STAPE_CMP_ID = 506;

/** What Stape keeps in this browser. If one is still there after the host was cleared, the platform is set to "All
 *  subdomains": then an answer given elsewhere could count here, and a withdrawal could not remove it. */
export const STAPE_COOKIES: readonly string[] = ['stape_consent', 'euconsent-v2', 'addtl_consent', 'gpp', 'stape_cmp_audit_pending'];

/** The longest wait for Stape's scripts, and for its two interfaces to agree once the player has answered. */
export const STAPE_PATIENCE_MS = 10_000;
const LOOK_MS = 100;

/** The fields used of Stape's documented `ConsentDecision`. */
export interface StapeDecision {
  decision?: unknown;
  source?: unknown;
  model?: unknown;
  tcf?: unknown;
  timestamp?: unknown;
  tcfNarrowed?: unknown;
}

interface StapeCmp {
  on?: (event: 'ready' | 'change', listener: (decision: StapeDecision) => void) => unknown;
}

/** What Stape and its consent string say together, once the player has answered. The string's own data say that GDPR applies;
 *  Stape's name for the law differs by country. `none`: not something to rely on. A no is
 *  taken from either side; a yes needs both, for everything the window offered. */
export function stapeAnswer(said: StapeDecision, tc: TcData, vendors: readonly number[], now: number): 'granted' | 'refused' | 'none' {
  if (said.source === 'gpc') return 'refused';
  if (said.source !== 'user') return 'none'; // a starting position, or a window closed without an answer
  if (said.decision === 'denied' || said.decision === 'partial' || said.tcfNarrowed !== undefined) return 'refused';
  if (said.decision !== 'granted' || said.tcf !== true || said.model !== 'blocking-consent') return 'none';
  if (typeof said.timestamp !== 'number' || !(said.timestamp <= now && now - said.timestamp < STRING_LASTS_MS)) return 'none';
  const answer = answerIn(tc, now);
  if (answer !== 'granted') return answer;
  const string = readTcString(tc.tcString)!;
  if (tc.cmpId !== STAPE_CMP_ID || string.cmpId !== STAPE_CMP_ID || string.purposeOneLeftOut || !string.standardTexts) return 'none';
  // TCF 2.3: a string must say which vendors the player was shown
  if (!string.disclosed || vendors.some((id) => !string.disclosed!(id) || PURPOSES.some((p) => string.forbidden(p, id)))) return 'none';
  return vendors.every((id) => string.vendor(id) && tc.vendor?.consents?.[id] === true) ? 'granted' : 'refused';
}

export interface StapePlatformOptions {
  /** Runs the snippet that Stape gives for the container, unchanged. */
  readonly snippet: () => void;
  /** The IAB numbers of the companies that take part in the ads: each must have the player's consent. Playgama has to tell you
   *  who they are. Write `[]` only when you know that there are none; "I don't know" means that no ad may be shown. */
  readonly vendors: readonly number[];
  /** The separate consent for Playgama itself: a `ChoicePlatform` whose notice names it. */
  readonly playgama: ConsentPlatform & { readonly signal: 'own' };
  readonly now?: () => number;
}

export class StapePlatform implements ConsentPlatform {
  readonly signal = 'tcf';
  readonly cookies = STAPE_COOKIES;
  onChange: () => void = () => {};
  private loaded = false;
  /** Stape's part of the answer. */
  private said: Consent = 'pending';
  private until = 0;
  private decision: StapeDecision | null = null;
  private tc: TcData | null = null;
  /** When Stape's window came up on this page. */
  private shown = Infinity;
  private wait: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: StapePlatformOptions) {
    const { vendors, playgama } = options;
    if (!Array.isArray(vendors) || !vendors.every((id) => Number.isInteger(id) && id > 0)) throw new Error('A list of vendors by IAB number is needed');
    if (playgama?.signal !== 'own') throw new Error('Playgama needs a consent of its own');
  }

  get state(): Consent {
    const first = this.options.playgama.state;
    if (first !== 'granted') return first;
    return this.said === 'granted' && this.now() >= this.until ? 'none' : this.said;
  }

  /** A yes needs both answers from this page; a no is one, whichever window it was given in. */
  get answered(): boolean {
    const { playgama } = this.options;
    const here = typeof this.decision?.timestamp === 'number' && this.decision.source === 'user' && this.decision.timestamp >= this.shown;
    if (playgama.state !== 'granted') return playgama.answered;
    return here && (this.said === 'refused' || (playgama.answered && this.tc?.eventStatus === 'useractioncomplete'));
  }

  start(): void {
    const { playgama } = this.options;
    playgama.onChange = () => {
      this.onChange();
      if (playgama.state !== 'granted' || this.loaded) return;
      this.loaded = true;
      this.load();
    };
    playgama.start();
  }

  private load(): void {
    this.hurry();
    try {
      this.options.snippet();
    } catch {
      return this.become('none');
    }
    this.find('__stapeCmp', (cmp: StapeCmp) => typeof cmp?.on === 'function', (cmp) => {
      for (const event of ['ready', 'change'] as const) {
        cmp.on!(event, (decision) => {
          this.decision = decision;
          this.weigh();
        });
      }
    });
    this.find('__tcfapi', (api: TcfApi) => typeof api === 'function', (api) => {
      api('addEventListener', 2, (tc, success) => {
        this.tc = success === true ? tc : null;
        if (tc?.eventStatus === 'cmpuishown') this.shown = Math.min(this.shown, this.now());
        if (this.tc) this.weigh();
        else this.become('none');
      });
    });
  }

  /** Both scripts load asynchronously, and Stape documents looking for them like this. */
  private find<T>(name: string, there: (found: T) => boolean, use: (found: T) => void): void {
    const look = (): void => {
      if (this.over()) return clearInterval(watch);
      const found = (window as unknown as Record<string, T>)[name]!;
      if (!there(found)) return;
      clearInterval(watch);
      try {
        use(found);
      } catch {
        this.become('none');
      }
    };
    const watch = setInterval(look, LOOK_MS);
    look();
  }

  private weigh(): void {
    if (this.over()) return;
    const { decision, tc } = this;
    if (decision && (decision.source === 'gpc' || (decision.source === 'user' && decision.decision === 'denied'))) return this.become('refused');
    if (this.said === 'granted' && decision?.source !== 'user') return this.become('refused'); // `reset()`: a withdrawal
    if (tc?.cmpStatus === 'error') return this.become('none');
    if (!decision || !tc) return;
    if (tc.eventStatus === 'cmpuishown' && decision.source === 'implied') return this.become('asking');
    const settled = tc.eventStatus === 'tcloaded' || tc.eventStatus === 'useractioncomplete';
    // one interface may speak before the other: until they agree nothing is granted, and not for long
    if (!settled || decision.source !== 'user') return this.become('pending');
    this.until = Math.min(readTcString(tc.tcString)?.updated ?? 0, Number(decision.timestamp)) + STRING_LASTS_MS;
    this.become(stapeAnswer(decision, tc, this.options.vendors, this.now()));
  }

  /** For good: nothing that Stape says later brings an ended answer back. */
  private over(): boolean {
    return this.said === 'refused' || this.said === 'none';
  }

  private hurry(): void {
    this.wait ??= setTimeout(() => this.become('none'), STAPE_PATIENCE_MS);
  }

  private become(state: Consent): void {
    if (this.over()) return;
    this.said = state;
    if (state === 'pending') this.hurry();
    else {
      clearTimeout(this.wait);
      this.wait = undefined;
    }
    this.onChange();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}
