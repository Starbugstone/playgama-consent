// One manual interstitial from Playgama's SDK v0.3 (https://wiki.playgama.com/playgama-ad/integration/standalone-sdk).
// Nothing is loaded before the first `prepare` or `request`. No other format is offered: no preroll, banner, rewarded ad
// or automatic interstitial.
import type { Signal } from './platform';

interface OutOfPageAd {
  readonly state: string;
  show(): void;
  addEventListener(event: 'ready' | 'rendered' | 'empty' | 'closed', fn: () => void): void;
}

interface PgAds {
  init(options?: { gameId?: string }): Promise<void>;
  requestOutOfPageAd(type: 'interstitial'): Promise<OutOfPageAd>;
}

type SdkWindow = Window & { pgAds?: PgAds; pgAdsCallbacks?: Array<() => void> };

export interface AdEvents {
  /** An ad is still wanted and still allowed. Asked again before every step that contacts Playgama. */
  wanted(): boolean;
  /** An ad is loaded; `show` puts it on screen and may throw. */
  ready(show: () => void): void;
  rendered(): void;
  closed(): void;
  /** No ad: no fill, a blocked or broken SDK, a rejected request, or no longer wanted. */
  none(): void;
}

export interface AdSource {
  /** The consent signals that the service documents it can work with. The host refuses to start with any other platform. */
  readonly accepts: readonly Signal[];
  /** Loads the SDK ahead of a request, so the ad itself can be asked for close to its moment. */
  prepare(wanted: () => boolean): void;
  request(on: AdEvents): void;
}

export interface PlaygamaOptions {
  /** The account's public client ID. */
  readonly clid: string;
  /** Tells the account's games apart in its reports. */
  readonly gameId: string;
}

/** The SDK documents no way to take back a request or a `show`. Removing the frame it runs in does. */
export class PlaygamaSource implements AdSource {
  /** The SDK documents that it reads IAB TCF 2.x, and no other way to tell it an answer. */
  readonly accepts = ['tcf'] as const;
  /** One load and one start per page: a blocked or broken SDK stays that way and is never fetched again. */
  private script: Promise<PgAds> | null = null;
  private started: Promise<void> | null = null;

  constructor(private readonly options: PlaygamaOptions) {}

  prepare(wanted: () => boolean): void {
    void this.sdk(wanted).catch(() => {}); // the request that follows reports it
  }

  request(on: AdEvents): void {
    void this.ask(on).catch(() => on.none());
  }

  private async sdk(wanted: () => boolean): Promise<PgAds | null> {
    if (!wanted()) return null;
    const sdk = await (this.script ??= load(`https://playgama.com/ads/v0.3.js?clid=${encodeURIComponent(this.options.clid)}`));
    if (!wanted()) return null;
    await (this.started ??= sdk.init({ gameId: this.options.gameId }));
    return wanted() ? sdk : null;
  }

  private async ask(on: AdEvents): Promise<void> {
    const sdk = await this.sdk(on.wanted);
    if (!sdk || !on.wanted()) return on.none(); // it may have changed while this waited its turn
    const ad = await sdk.requestOutOfPageAd('interstitial');
    let told = false;
    const ready = (): void => {
      if (told) return;
      told = true;
      on.ready(() => ad.show());
    };
    ad.addEventListener('ready', ready);
    ad.addEventListener('rendered', () => on.rendered());
    ad.addEventListener('empty', () => on.none());
    ad.addEventListener('closed', () => on.closed());
    if (ad.state === 'ready') ready();
    else if (ad.state === 'empty') on.none();
  }
}

function load(url: string): Promise<PgAds> {
  return new Promise((resolve, reject) => {
    // a blocker's empty script never runs this: the caller's own time limit then ends the wait
    const page = window as SdkWindow;
    (page.pgAdsCallbacks ??= []).push(() => {
      if (page.pgAds) resolve(page.pgAds);
      else reject(new Error('Playgama SDK missing'));
    });
    const script = document.createElement('script');
    script.async = true;
    script.src = url;
    script.onerror = () => reject(new Error('Playgama SDK blocked'));
    document.head.append(script);
  });
}
