// Stape's consent platform, number 506 in IAB Europe's register, together with a separate consent for Playgama, which no IAB
// platform can name because it is not on the vendor list. Playgama is asked about first, in a window of our own: a no there
// never loads anything from Stape. Neither answer is ever passed off as the other, and nothing here writes a signal.
// Stape's side: https://stape.io/helpdesk/documentation/stape-cmp-javascript-api
import { GRANTED_KEY } from './keys';
import type { ConsentPlatform } from './platform';
import type { Consent } from './protocol';
import { readTcString } from './tc-string';
import { PURPOSES, STRING_LASTS_MS, answerIn, type TcData, type TcfApi } from './tcf';

const STAPE_CMP_ID = 506;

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

/** A string counts time in tenths of a second, so a new one may be rounded up to just ahead of the clock. */
const STRING_STEP_MS = 100;

/** The player's own decision, as Stape tells it. Anything less than everything offered is a no. `none`: not something to rely
 *  on, such as a starting position or a window closed without an answer. */
export function decisionIn(said: StapeDecision, now: number): 'granted' | 'refused' | 'none' {
  if (said.source === 'gpc') return 'refused';
  if (said.source !== 'user') return 'none';
  if (said.decision === 'denied' || said.decision === 'partial' || said.tcfNarrowed !== undefined) return 'refused';
  if (said.decision !== 'granted' || !asks(said)) return 'none';
  const { timestamp } = said;
  return typeof timestamp === 'number' && timestamp <= now && now - timestamp < STRING_LASTS_MS ? 'granted' : 'none';
}

/** Stape is set to ask under TCF and to wait for the answer. Anything else only informs, or allows by default. */
const asks = (said: StapeDecision): boolean => said.tcf === true && said.model === 'blocking-consent';

/** What Stape's consent string and the data beside it say. */
export function stringIn(tc: TcData, vendors: readonly number[], now: number): 'granted' | 'refused' | 'none' {
  const answer = answerIn(tc, now + STRING_STEP_MS);
  if (answer === 'none') return answer;
  const string = readTcString(tc.tcString)!;
  if (tc.cmpId !== STAPE_CMP_ID || string.cmpId !== STAPE_CMP_ID || string.purposeOneLeftOut || !string.standardTexts) return 'none';
  // TCF 2.3: a string must say which vendors the player was shown
  if (!string.disclosed || vendors.some((id) => !string.disclosed!(id) || PURPOSES.some((p) => string.forbidden(p, id)))) return 'none';
  return answer === 'granted' && vendors.every((id) => string.vendor(id) && tc.vendor?.consents?.[id] === true) ? 'granted' : 'refused';
}

/** Stape's two cookies as they are now: the one sign of what the player did in another tab. A partial no may change only
 *  `stape_consent`. */
const cookies = (): string => document.cookie.split(/; */).filter((c) => /^(stape_consent|euconsent-v2)=/.test(c)).sort().join('; ');

/** With what has ended behind it: a decision by its time, or every string of one date. A clock set back doesn't bring it back, on later
 *  visits neither, whatever stands beside it then. Each has a note of its own, as another tab may be noting a newer one, and the
 *  cookies are left alone, as another tab may be writing a newer answer there. A new yes clears the notes with the rest of the host. */
export const STAPE_ENDED_KEY = 'playgama-consent-stape-ended-';

/** One cookie's part of an answer, and when that ends. */
interface Half {
  readonly note: string;
  readonly ends: number;
  /** Only a decision has it. */
  readonly timestamp?: number;
}

/** A yes as those cookies keep it. */
interface Kept {
  readonly string: string;
  readonly timestamp: number;
  readonly halves: readonly Half[];
}

/** `stape_consent` is documented as the decision in URL-encoded JSON, with its end in seconds. */
function halfIn(cookie: string): Half[] {
  const value = cookie.slice(cookie.indexOf('=') + 1);
  if (!cookie.startsWith('stape_consent=')) {
    const updated = readTcString(value)?.updated;
    return updated === undefined ? [] : [{ note: `${STAPE_ENDED_KEY}string-${updated}`, ends: updated + STRING_LASTS_MS }];
  }
  try {
    const said = JSON.parse(decodeURIComponent(value)) as StapeDecision & { expires_at?: unknown };
    const { timestamp, expires_at: end } = said;
    if (typeof timestamp !== 'number') return [];
    const yes = typeof end === 'number' && decisionIn(said, timestamp) === 'granted';
    return [{ note: `${STAPE_ENDED_KEY}${timestamp}`, ends: yes ? Math.min(end * 1000, timestamp + STRING_LASTS_MS) : Infinity, timestamp }];
  } catch {
    return [];
  }
}
const halvesIn = (held: string): Half[] => held.split('; ').flatMap(halfIn);

/** Null for anything but one string beside one yes. */
function keptIn(held: string): Kept | null {
  const string = /^euconsent-v2=([^;]*); stape_consent=[^;]*$/.exec(held)?.[1];
  const halves = halvesIn(held);
  const timestamp = halves[1]?.timestamp;
  return string !== undefined && timestamp !== undefined && halves[1]!.ends !== Infinity ? { string, timestamp, halves } : null;
}

/** Whether one of them is over. Each that is gets its note, also when the other is missing or newer. */
function ended(halves: readonly Half[], now: number): boolean {
  return halves.filter((half) => {
    try {
      if (window.localStorage.getItem(half.note) !== null) return true;
      if (now < half.ends) return false;
      window.localStorage.setItem(half.note, '1');
      if (window.localStorage.getItem(half.note) !== null) return true; // some browsers drop a write without a word
    } catch {
      /* full or blocked */
    }
    withoutNote(half);
    return true;
  }).length > 0;
}

/** Then the grant goes, so that nothing counts before the host is cleared and the player asked again. If the cookies hold another
 *  answer by now, the ended one can't come back anyway, and a newer yes or no is not to be lost. */
function withoutNote(half: Half): void {
  try {
    const held = halvesIn(cookies());
    // a string is an answer only beside a decision from its time
    const counts = half.timestamp !== undefined || held.some(({ timestamp }) => timestamp !== undefined && timestamp < half.ends);
    if (counts && held.some(({ note }) => note === half.note)) window.localStorage.removeItem(GRANTED_KEY);
  } catch {
    /* blocked: then no grant counts */
  }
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
  /** Stape's part of the answer. */
  private said: Consent = 'pending';
  /** The one yes of this page, and the cookies that keep it. */
  private yes: (Kept & { readonly cookies: string }) | null = null;
  /** That yes has been seen not to hold any more. */
  private lost = false;
  /** A string on this page has said no. */
  private denied = false;
  private decision: StapeDecision | null = null;
  private tc: TcData | null = null;
  /** When Stape's window last came up on this page. */
  private shown: number | null = null;
  /** `pending` ends here. */
  private deadline = 0;
  private watch: ReturnType<typeof setInterval> | undefined;
  private hears = { stape: false, tcf: false };

  private readonly options: StapePlatformOptions;

  constructor(options: StapePlatformOptions) {
    const { vendors, playgama } = options;
    if (!Array.isArray(vendors) || !vendors.every((id) => Number.isInteger(id) && id > 0)) throw new Error('A list of vendors by IAB number is needed');
    if (playgama?.signal !== 'own') throw new Error('Playgama needs a consent of its own');
    this.options = { ...options, vendors: [...vendors] };
  }

  get state(): Consent {
    const first = this.options.playgama.state;
    if (first !== 'granted') return first;
    return this.said === 'granted' && !this.holds() ? 'none' : this.said;
  }

  /** A yes needs both answers from this page; a no is one, whichever window it was given in. */
  get answered(): boolean {
    const { playgama } = this.options;
    if (playgama.state !== 'granted') return playgama.answered;
    if (this.shown === null) return false;
    const complete = this.tc?.eventStatus === 'useractioncomplete';
    return this.said === 'refused' ? complete || this.decision?.source === 'user' : complete && playgama.answered;
  }

  start(): void {
    const { playgama } = this.options;
    playgama.onChange = () => {
      this.onChange();
      if (playgama.state !== 'granted' || this.watch !== undefined) return;
      this.deadline = this.now() + STAPE_PATIENCE_MS;
      this.watch = setInterval(() => this.look(), LOOK_MS);
      ended(halvesIn(cookies()), this.now()); // noted even if Stape doesn't come
      try {
        this.options.snippet();
      } catch {
        this.become('none');
      }
      this.look();
    };
    playgama.start();
  }

  /** Stape's scripts load asynchronously, and it documents looking for them like this. */
  private look(): void {
    if (this.over()) return;
    try {
      this.listen();
    } catch {
      return this.become('none');
    }
    if (this.said === 'pending' && this.now() >= this.deadline) this.become('none');
    else if (this.said === 'granted' && !this.holds()) this.become('none');
    else if (this.said === 'pending') this.weigh();
  }

  private listen(): void {
    const { __stapeCmp: cmp, __tcfapi: api } = window as { __stapeCmp?: StapeCmp; __tcfapi?: TcfApi };
    if (!this.hears.stape && typeof cmp?.on === 'function') {
      this.hears.stape = true;
      const hear = (decision: StapeDecision): void => {
        this.decision = decision;
        this.weigh();
      };
      cmp.on('ready', hear);
      cmp.on('change', hear);
    }
    if (!this.hears.tcf && typeof api === 'function') {
      this.hears.tcf = true;
      api('addEventListener', 2, (tc, success) => {
        if (success !== true || !tc) return this.become('none');
        this.tc = tc;
        if (tc.eventStatus === 'cmpuishown') this.shown = this.now();
        this.weigh();
      });
    }
  }

  /** A no from either side counts at once. A yes waits for both, and for the cookies that keep it. */
  private weigh(): void {
    const { decision, tc, yes } = this;
    const now = this.now();
    const held = cookies();
    const kept = keptIn(held);
    const old = ended(halvesIn(held), now); // looked at first, so that it is noted whatever Stape makes of it
    const said = decision ? decisionIn(decision, now) : 'none';
    const string = tc?.eventStatus === 'tcloaded' || tc?.eventStatus === 'useractioncomplete' ? stringIn(tc, this.options.vendors, now) : null;
    this.denied ||= string === 'refused';
    if (said === 'refused' || (this.denied && (tc!.eventStatus === 'useractioncomplete' || decision?.source === 'user'))) return this.become('refused');
    // `reset()` is a withdrawal, and it opens the window again. Which of the two is heard first is not documented
    if (yes && (decision?.source !== 'user' || tc?.eventStatus === 'cmpuishown')) return this.become('refused');
    // a window that only informs is not waited for
    if ((decision && !asks(decision)) || tc?.gdprApplies === false || tc?.cmpStatus === 'error') return this.become('none');
    // a yes stands as it was given or not at all: it is never paused or renewed
    if (yes) return said === 'granted' && string === 'granted' && tc!.tcString === yes.string ? undefined : this.become('none');
    if (!decision || !tc) return;
    // a decision from before the window came up is not the answer to it
    const answer = decision.source === 'user' && !(this.shown !== null && Number(decision.timestamp) <= this.shown) ? said : null;
    if (tc.eventStatus === 'cmpuishown' && answer === null) return this.become('asking');
    // one interface may speak before the other: until they agree nothing is granted, and not for long
    if (!string || !answer) return this.become('pending');
    if (string === 'none' || answer === 'none') return this.become('none');
    if (!kept || old || kept.string !== tc.tcString || kept.timestamp !== decision.timestamp) return this.become('pending');
    this.yes = { ...kept, cookies: held };
    this.become('granted');
  }

  /** Once it has been seen not to, it never does again. */
  private holds(): boolean {
    const { yes } = this;
    if (!yes || this.lost) return false;
    const old = ended(yes.halves, this.now());
    this.lost = old || this.now() < yes.timestamp || cookies() !== yes.cookies; // nor does an answer from the future count
    return !this.lost;
  }

  /** For good: nothing that Stape says later brings an ended answer back. */
  private over(): boolean {
    return this.said === 'refused' || this.said === 'none';
  }

  private become(state: Consent): void {
    if (this.over() || state === this.said) return;
    this.said = state;
    this.deadline = this.now() + STAPE_PATIENCE_MS;
    if (this.over()) clearInterval(this.watch);
    this.onChange();
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}
