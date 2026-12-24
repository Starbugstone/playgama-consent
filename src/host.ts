// The ad host's half, for a page on a host that serves nothing else. It obeys one parent, the game's exact origin. It
// asks the consent platform before anything is loaded from Playgama, on every visit, and it answers "no" to everything
// that is not a clear yes.
import type { AdSource } from './playgama';
import { unwrap, wrap, type FromHost, type ToHost } from './protocol';
import type { ConsentPlatform } from './tcf';

export { PlaygamaSource, type AdEvents, type AdSource, type PlaygamaOptions } from './playgama';
export type { Consent } from './protocol';
export { PURPOSES, STRING_LASTS_MS, TcfPlatform, type ConsentPlatform, type TcData, type TcfApi, type TcfPlatformOptions } from './tcf';

export interface HostOptions {
  /** The game's origin, such as `https://game.example`. The server must also forbid every other page to frame this one
   *  (Content-Security-Policy: frame-ancestors). */
  readonly gameOrigin: string;
  readonly platform: ConsentPlatform;
  readonly source: AdSource;
}

/**
 * Names the player's yes for which the platform asked on this host, in its own window, and was told yes. No other grant
 * counts: whatever a platform still remembers from before a no, and wherever it remembers it, is not an answer to a new
 * yes.
 */
export const GRANTED_KEY = 'playgama-consent-granted';

export function serveFrame({ gameOrigin, platform, source }: HostOptions): void {
  const id = window.location.hash.slice(1);
  if (window.parent === window || !id) return;
  const say = (message: FromHost): void => window.parent.postMessage(wrap(id, message), gameOrigin);
  /** The player's yes that this frame works for. */
  let yes = '';
  let asked = false;
  const allowed = (): boolean => platform.state === 'granted' && grantedFor() === yes;
  let job: 'confirm' | 'prepare' | null = null;
  let requested = false;
  let sent = false;
  let show: (() => void) | null = null;

  const proceed = (): void => {
    if (job !== 'prepare') return;
    if (platform.state === 'pending') return;
    if (!allowed()) return say({ type: 'none' });
    source.prepare(allowed);
    if (!requested || sent) return;
    sent = true;
    source.request({
      wanted: allowed,
      ready: (put) => {
        show = put;
        say({ type: 'ready' });
      },
      rendered: () => say({ type: 'rendered' }),
      closed: () => say({ type: 'closed' }),
      none: () => say({ type: 'none' }),
    });
  };

  window.addEventListener('message', (e: MessageEvent<unknown>) => {
    if (e.source !== window.parent || e.origin !== gameOrigin) return;
    const message = unwrap<ToHost>(e.data, id);
    if (!message) return;
    if (message.type === 'forget') {
      void wipe().then((done) => say({ type: done ? 'forgotten' : 'none' }));
    } else if ((message.type === 'confirm' || message.type === 'prepare') && !job) {
      job = message.type;
      yes = message.yes;
      platform.onChange = () => {
        if (platform.state === 'asking') asked = true;
        if (platform.state === 'granted' && asked) remember(yes);
        say({ type: 'consent', state: platform.state === 'granted' && !allowed() ? 'none' : platform.state });
        proceed();
      };
      // so that the platform asks: a grant for another yes would not count
      void (grantedFor() === yes ? Promise.resolve() : wipe()).then(() => platform.start());
    } else if (message.type === 'request' && job === 'prepare') {
      requested = true;
      proceed();
    } else if (message.type === 'show' && show) {
      const put = show;
      show = null;
      try {
        if (allowed()) return put();
      } catch {
        /* no ad */
      }
      say({ type: 'none' });
    }
  });
  say({ type: 'hello' });
}

function grantedFor(): string | null {
  try {
    return window.localStorage.getItem(GRANTED_KEY);
  } catch {
    return null;
  }
}

function remember(yes: string): void {
  try {
    window.localStorage.setItem(GRANTED_KEY, yes);
  } catch {
    /* blocked or full: then no grant counts */
  }
}

/** Local and session storage, IndexedDB, and the cookies set for this host at the root path. Without a Domain attribute a
 *  cookie is removed here only, never from the parent domain. False when a removal is known to have failed. */
async function wipe(): Promise<boolean> {
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0]!.trim();
      if (!name) continue;
      // names starting with __Host- or __Secure- need the first, and partitioned cookies the second
      document.cookie = `${name}=; Max-Age=0; Path=/; Secure`;
      document.cookie = `${name}=; Max-Age=0; Path=/; Secure; SameSite=None; Partitioned`;
    }
    const names = (await window.indexedDB.databases()).flatMap(({ name }) => name ?? []);
    const removed = await Promise.all(names.map((name) => new Promise<boolean>((resolve) => {
      const removal = window.indexedDB.deleteDatabase(name);
      removal.onsuccess = () => resolve(true);
      removal.onerror = removal.onblocked = () => resolve(false); // another tab still has it open
    })));
    return removed.every(Boolean);
  } catch {
    return false;
  }
}
