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
  const allowed = (): boolean => platform.state === 'granted';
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
      void wipe().then(() => say({ type: 'forgotten' }));
    } else if ((message.type === 'confirm' || message.type === 'prepare') && !job) {
      job = message.type;
      void belongTo(message.yes).then(() => {
        platform.onChange = () => {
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

/** An answer given for another yes never counts: the player has said no in between, or was asked afresh. This holds even
 *  if the clearing after that no never reached this host. */
async function belongTo(yes: string): Promise<void> {
  let kept: string | null = null;
  quietly(() => (kept = window.localStorage.getItem(YES_KEY)));
  if (kept === yes) return;
  await wipe();
  quietly(() => window.localStorage.setItem(YES_KEY, yes));
}

/** Everything on this host. Without a Domain attribute a cookie is removed here only, never from the parent domain. */
async function wipe(): Promise<void> {
  quietly(() => window.localStorage.clear());
  quietly(() => window.sessionStorage.clear());
  quietly(() => {
    for (const pair of document.cookie.split(';')) {
      const name = pair.split('=')[0]!.trim();
      if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
  });
  try {
    const names = (await window.indexedDB.databases()).flatMap(({ name }) => name ?? []);
    await Promise.all(names.map((name) => new Promise<void>((resolve) => {
      const removal = window.indexedDB.deleteDatabase(name);
      removal.onsuccess = removal.onerror = removal.onblocked = () => resolve();
    })));
  } catch {
    /* blocked, or too old to list them */
  }
}

function quietly(work: () => void): void {
  try {
    work();
  } catch {
    /* blocked storage holds nothing */
  }
}
