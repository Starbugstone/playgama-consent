// The ad host's half, for a page on a host that serves nothing else. It obeys one parent, the game's exact origin. It
// asks the consent platform before anything is loaded from Playgama, on every visit, and it answers "no" to everything
// that is not a clear yes.
import type { AdSource } from './playgama';
import type { ConsentPlatform } from './platform';
import { unwrap, wrap, type FromHost, type ToHost } from './protocol';

export { PlaygamaSource, type AdEvents, type AdSource, type PlaygamaOptions } from './playgama';
export type { ConsentPlatform, Signal } from './platform';
export type { Consent } from './protocol';
export { STAPE_PATIENCE_MS, StapePlatform, type StapePlatformOptions } from './stape';
export { PURPOSES, STRING_LASTS_MS, TcfPlatform, type TcData, type TcfApi, type TcfPlatformOptions } from './tcf';

export interface HostOptions {
  /** The game's origin, such as `https://game.example`. The server must also forbid every other page to frame this one
   *  (Content-Security-Policy: frame-ancestors). */
  readonly gameOrigin: string;
  /**
   * The publisher's own rule for who may be offered ads, by age above all. It runs for every job, before the platform.
   * Only `true` goes on: with `false`, `null` (not known) or an error, nobody is asked, nothing is loaded and there is no
   * ad. `false` also clears what this host holds, which ends the ads of other tabs. There is no default, and this package
   * does not decide or check anyone's age. A player's word about their age proves nothing.
   */
  readonly eligible: () => boolean | null | Promise<boolean | null>;
  readonly platform: ConsentPlatform;
  readonly source: AdSource;
}

/**
 * Each names the player's yes for which the platform asked on this host, in its own window, and was told yes, or no. No
 * other grant counts: whatever a platform still remembers from before a no, and wherever it remembers it, is not an answer
 * to a new yes. A refusal is kept only so that the same question is not asked twice.
 */
export const GRANTED_KEY = 'playgama-consent-granted';
export const REFUSED_KEY = 'playgama-consent-refused';
/** Set for a moment to end the jobs of every tab. */
export const ENDED_KEY = 'playgama-consent-ended';
/** How often a job looks whether it still may go on: an answer can reach its end while an ad is up. */
export const CHECK_MS = 1000;
/** How many of those looks a platform may take to check its answer again. */
export const CHECKS_PAUSED = 5;

/** Throws when the source does not document that it can work with the platform's kind of answer. */
export function serveFrame({ gameOrigin, eligible, platform, source }: HostOptions): void {
  if (!source.accepts.includes(platform.signal)) throw new Error(`This ad source has no documented way to respect a consent of kind "${platform.signal}"`);
  if (typeof eligible !== 'function') throw new Error('A rule for who may be offered ads is needed');
  const id = window.location.hash.slice(1);
  if (window.parent === window || !id) return;
  const say = (message: FromHost): void => window.parent.postMessage(wrap(id, message), gameOrigin);
  /** The player's yes that this frame works for. */
  let yes = '';
  let job: 'confirm' | 'prepare' | 'forget' | null = null;
  /** The player may be offered ads, and nothing is left from another yes. */
  let started = false;
  /** For good: whatever is said later, this job does nothing more. */
  let over = false;
  let wasAllowed = false;
  /** Counts the grants: a platform may take one back and give another. */
  let grant = 0;
  let inForce = false;
  /** The grant for which the game has confirmed that the yes still stands. */
  let loaded = 0;
  let paused = 0;
  let prepared = false;
  let requested = false;
  let sent = false;
  let show: (() => void) | null = null;
  let watch: ReturnType<typeof setInterval> | undefined;
  /** A refusal wins, should the storage not let go of an older grant. */
  const allowed = (): boolean =>
    started && !over && platform.state === 'granted' && heldFor(GRANTED_KEY) === yes && heldFor(REFUSED_KEY) !== yes;
  const cleared = (): boolean => allowed() && loaded === grant;

  const end = (): void => {
    if (over) return;
    over = true;
    clearInterval(watch);
    document.documentElement.inert = true; // a press on a window that is about to go answers nothing
    say({ type: 'none' });
  };
  /** `pending` is a pause, as a platform may check its answer again. Anything else that is not a grant ends the job. */
  const check = (): void => {
    if (wasAllowed && platform.state !== 'pending' && !allowed()) end();
  };

  const proceed = (): void => {
    if (over || job !== 'prepare' || !started || platform.state === 'pending') return;
    if (!allowed()) return end();
    if (!cleared()) return;
    if (!prepared) source.prepare(cleared);
    prepared = true;
    if (!requested || sent) return;
    sent = true;
    source.request({
      wanted: cleared,
      ready: (put) => {
        show = put;
        say({ type: 'ready' });
      },
      rendered: () => say({ type: 'rendered' }),
      closed: () => say({ type: 'closed' }),
      none: end,
    });
  };

  const begin = async (): Promise<void> => {
    const may = await ask(eligible);
    if (over) return;
    if (may === false) {
      clearLocal(); // so that a full storage has room for the word to the other tabs
      store(ENDED_KEY, id);
    }
    // what is left from another yes goes first, so that the platform asks; if it can't go, the player's no still waits
    const known = heldFor(GRANTED_KEY) === yes || heldFor(REFUSED_KEY) === yes;
    const clean = may === false || (may === true && !known) ? await wipe(platform.cookies) : true;
    if (over) return;
    if (may !== true || !clean) {
      say({ type: 'consent', state: 'none' });
      return end();
    }
    started = true;
    watch = setInterval(() => {
      paused = platform.state === 'pending' ? paused + 1 : 0;
      if (wasAllowed && paused >= CHECKS_PAUSED) end();
      else check();
    }, CHECK_MS);
    platform.onChange = () => {
      if (over) return;
      const { state, answered } = platform;
      if (state === 'granted' && answered && !wasAllowed) {
        store(REFUSED_KEY, null);
        store(GRANTED_KEY, yes);
      } else if (state === 'refused' && (answered || heldFor(GRANTED_KEY) === yes)) {
        store(GRANTED_KEY, null); // which ends the jobs of other tabs too, however the platform learned of the no
        store(REFUSED_KEY, yes);
      }
      const before = inForce;
      inForce = allowed();
      wasAllowed ||= inForce;
      if (inForce && !before) grant++;
      if (state === 'granted') say(inForce ? { type: 'consent', state, grant } : { type: 'consent', state: 'none' });
      else say({ type: 'consent', state });
      check();
      proceed();
    };
    platform.start();
  };

  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === ENDED_KEY && newValue !== null && job && job !== 'forget') end();
    else check(); // another tab has cleared this host, or holds a newer answer
  });

  window.addEventListener('message', (e: MessageEvent<unknown>) => {
    if (e.source !== window.parent || e.origin !== gameOrigin) return;
    const message = unwrap<ToHost>(e.data, id);
    if (!message) return;
    if (message.type === 'forget' && !job) {
      job = 'forget';
      void wipe(platform.cookies).then((done) => say({ type: done ? 'forgotten' : 'none' }));
    } else if ((message.type === 'confirm' || message.type === 'prepare') && !job) {
      job = message.type;
      yes = message.yes;
      void begin();
    } else if (message.type === 'load' && job === 'prepare') {
      loaded = message.grant;
      proceed();
    } else if (message.type === 'request' && job === 'prepare') {
      requested = true;
      proceed();
    } else if (message.type === 'show' && show) {
      const put = show;
      show = null;
      try {
        if (cleared()) return put();
      } catch {
        /* no ad */
      }
      end();
    }
  });
  say({ type: 'hello' });
}

async function ask(rule: HostOptions['eligible']): Promise<boolean | null> {
  try {
    return await rule();
  } catch {
    return null;
  }
}

function heldFor(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function clearLocal(): void {
  try {
    window.localStorage.clear();
  } catch {
    /* blocked: nothing is held */
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    /* blocked or full: then no grant counts */
  }
}

/** Local and session storage, IndexedDB, and the cookies set for this host at the root path. Without a Domain attribute a
 *  cookie is removed here only, never from the parent domain. False when a removal is known to have failed, or when one of
 *  the platform's own cookies is still there. */
async function wipe(own: readonly string[] = []): Promise<boolean> {
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
    if (window.localStorage.length || window.sessionStorage.length) return false;
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0]!.trim();
      if (!name) continue;
      // a frame may only write such cookies, and partitioned ones are kept apart
      for (const jar of ['', '; Partitioned']) document.cookie = `${name}=; Max-Age=0; Path=/; Secure; SameSite=None${jar}`;
    }
    const names = (await window.indexedDB.databases()).flatMap(({ name }) => name ?? []);
    const removed = await Promise.all(names.map((name) => new Promise<boolean>((resolve) => {
      const removal = window.indexedDB.deleteDatabase(name);
      removal.onsuccess = () => resolve(true);
      removal.onerror = removal.onblocked = () => resolve(false); // another tab still has it open
    })));
    // last, as another tab may have written meanwhile
    if ((await window.indexedDB.databases()).length) return false;
    if (window.localStorage.length || window.sessionStorage.length) return false;
    return removed.every(Boolean) && !document.cookie.split(';').some((pair) => own.includes(pair.split('=')[0]!.trim()));
  } catch {
    return false;
  }
}
