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

/** Which of the game's yeses the storage on this host belongs to. */
export const YES_KEY = 'playgama-consent-yes';

export function serveFrame({ gameOrigin, platform, source }: HostOptions): void {
  const id = window.location.hash.slice(1);
  if (window.parent === window || !id) return;
  const say = (message: FromHost): void => window.parent.postMessage(wrap(id, message), gameOrigin);
  /** The player's yes that this frame works for. */
  let yes = '';
  const allowed = (): boolean => platform.state === 'granted' && owner() === yes;
  let job: 'confirm' | 'prepare' | null = null;
  let requested = false;
  let asked = false;
  let show: (() => void) | null = null;

  const proceed = (): void => {
    if (job !== 'prepare') return;
    if (platform.state === 'pending') return;
    if (!allowed()) return say({ type: 'none' });
    source.prepare(allowed);
    if (!requested || asked) return;
    asked = true;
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
      void belongTo(yes).then((done) => {
        if (!done) return say({ type: 'none' });
        platform.onChange = () => {
          if (owner() !== yes) {
            // the player has changed their mind in another tab: what was just answered here must not count for the new yes
            void wipe();
            return say({ type: 'none' });
          }
          say({ type: 'consent', state: platform.state });
          proceed();
        };
        platform.start();
      });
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

const owner = (): string | null => {
  try {
    return window.localStorage.getItem(YES_KEY);
  } catch {
    return null;
  }
};

/** An answer given for another yes never counts: the player has said no in between, or was asked afresh. This holds even
 *  if the clearing after that no never reached this host. False when it can't be made sure of. */
async function belongTo(yes: string): Promise<boolean> {
  if (owner() === yes) return true;
  if (!(await wipe())) return false;
  try {
    window.localStorage.setItem(YES_KEY, yes);
  } catch {
    return false;
  }
  return owner() === yes;
}

/** Local and session storage, IndexedDB, and the cookies set for this host at the root path. Without a Domain attribute a
 *  cookie is removed here only, never from the parent domain. False when any of it may be left. */
async function wipe(): Promise<boolean> {
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0]!.trim();
      if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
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
