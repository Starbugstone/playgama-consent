// The game's half. Everything from outside (the consent platform, Playgama's SDK, the ad) runs in a frame on a host of
// its own, so none of it can reach the game's storage, page or session. Each job gets a new frame, and removing the frame
// ends the job at once, whatever was running in it. The other half is `serveFrame` (host.ts).
import { newId } from './preference';
import { unwrap, wrap, type Consent, type FromHost, type ToHost } from './protocol';

export type { Consent } from './protocol';

export interface Interstitial {
  /** Puts it on screen. Settles once it has gone, for whatever reason; never rejects. */
  show(): Promise<void>;
}

export interface RequestOptions {
  /** Aborting ends the request, or the ad on screen, at once. */
  readonly signal: AbortSignal;
  /** The frame gets ready first (consent checked, SDK loaded) and asks for an ad only once this resolves. */
  readonly when?: Promise<unknown>;
}

/** What a game talks to: `BreakFrame`, or a stand-in from `playgama-consent/pretend`. */
export interface Breaks {
  /** What the consent platform last said. `asking` after a request that gave nothing: it needs `confirm` first. */
  readonly consent: Consent;
  /** Lets the consent platform ask the player, or confirm an answer it holds. Settles with its answer; never rejects. */
  confirm(signal?: AbortSignal): Promise<Consent>;
  /** Null when there is no ad, for whatever reason; never rejects. */
  request(options: RequestOptions): Promise<Interstitial | null>;
  /** Clears all that the ad host stored in this browser. False when the host did not answer. */
  forget(): Promise<boolean>;
}

export type Purpose = 'consent' | 'break' | 'forget';

export interface BreakFrameOptions {
  /** The page that runs `serveFrame`, on a host that serves nothing else. */
  readonly url: string;
  /** The player's yes in force: an id that differs for every yes (`StoredPreference.yes`), or null. Read at every step. */
  readonly yes: () => string | null;
  /** Puts the frame on the page at its final size. Moving it later would load it again. */
  readonly mount: (frame: HTMLIFrameElement, purpose: Purpose) => void;
  /** How long to wait for a frame that says nothing, a platform that shows nothing, or a shown ad that never draws. */
  readonly patienceMs: number;
}

export class BreakFrame implements Breaks {
  consent: Consent = 'none';
  private current: Line | null = null;

  constructor(private readonly options: BreakFrameOptions) {
    if (new URL(options.url, window.location.href).origin === window.location.origin) {
      throw new Error('The frame needs an origin of its own');
    }
  }

  confirm(signal?: AbortSignal): Promise<Consent> {
    this.consent = 'none';
    return new Promise((resolve) => {
      const yes = this.options.yes();
      if (yes === null || signal?.aborted) return resolve('none');
      const line = this.open('consent', signal, (message) => {
        if (message.type === 'hello') {
          line.wait();
          if (this.options.yes() === yes) line.say({ type: 'confirm', yes });
          else line.close();
        } else if (message.type === 'consent') {
          this.consent = message.state;
          if (message.state === 'asking') line.stopWaiting();
          else if (message.state === 'pending') line.wait();
          else line.close();
        }
      }, () => {
        if (this.consent === 'pending' || this.consent === 'asking' || this.options.yes() !== yes) this.consent = 'none';
        resolve(this.consent);
      });
    });
  }

  request({ signal, when }: RequestOptions): Promise<Interstitial | null> {
    return new Promise((resolve) => {
      const yes = this.options.yes();
      if (yes === null || signal.aborted) return resolve(null);
      let gone: () => void = () => {};
      /** The same yes must still stand before every step that leads to an ad. */
      const step = (message: ToHost): void => {
        if (this.options.yes() === yes) line.say(message);
        else line.close();
      };
      let shown: Promise<void> | null = null;
      const show = (): Promise<void> => (shown ??= new Promise((done) => {
        if (line.closed) return done();
        gone = done;
        line.wait();
        step({ type: 'show' });
      }));
      const line = this.open('break', signal, (message) => {
        if (message.type === 'hello') {
          step({ type: 'prepare', yes });
          void Promise.resolve(when).then(() => step({ type: 'request' }), () => line.close());
        } else if (message.type === 'consent') this.consent = message.state;
        else if (message.type === 'ready') resolve({ show });
        else if (message.type === 'rendered') line.stopWaiting();
        else line.close();
      }, () => {
        resolve(null);
        gone();
      });
    });
  }

  forget(): Promise<boolean> {
    this.consent = 'none';
    return new Promise((resolve) => {
      let forgotten = false;
      const line = this.open('forget', undefined, (message) => {
        if (message.type === 'hello') {
          line.wait();
          line.say({ type: 'forget' });
        } else if (message.type === 'forgotten') {
          forgotten = true;
          line.close();
        }
      }, () => resolve(forgotten));
    });
  }

  /** One frame at a time: a new job ends the one before. */
  private open(purpose: Purpose, signal: AbortSignal | undefined, hear: (message: FromHost) => void, closed: () => void): Line {
    this.current?.close();
    const { url, mount, patienceMs } = this.options;
    return (this.current = new Line(url, (frame) => mount(frame, purpose), patienceMs, signal, hear, closed));
  }
}

/** One frame, and what is said through it. */
class Line {
  closed = false;
  private readonly id = newId();
  private readonly frame = document.createElement('iframe');
  private readonly origin: string;
  private greeted = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    url: string,
    mount: (frame: HTMLIFrameElement) => void,
    private readonly patienceMs: number,
    private readonly signal: AbortSignal | undefined,
    private readonly hear: (message: FromHost) => void,
    private readonly onClose: () => void,
  ) {
    const address = new URL(url, window.location.href);
    this.origin = address.origin;
    address.hash = this.id;
    window.addEventListener('message', this.listen);
    signal?.addEventListener('abort', this.close);
    this.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox');
    this.frame.referrerPolicy = 'origin';
    this.frame.src = address.href;
    this.wait();
    try {
      mount(this.frame);
    } catch {
      queueMicrotask(this.close); // once the caller holds this line
    }
  }

  say(message: ToHost): void {
    if (!this.closed) this.frame.contentWindow?.postMessage(wrap(this.id, message), this.origin);
  }

  /** Closes unless something is heard that stops the wait. */
  wait(): void {
    clearTimeout(this.timer);
    if (!this.closed) this.timer = setTimeout(this.close, this.patienceMs);
  }

  stopWaiting(): void {
    clearTimeout(this.timer);
  }

  readonly close = (): void => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    window.removeEventListener('message', this.listen);
    this.signal?.removeEventListener('abort', this.close);
    this.frame.remove();
    this.onClose();
  };

  private readonly listen = (e: MessageEvent<unknown>): void => {
    if (e.source !== this.frame.contentWindow || e.origin !== this.origin) return;
    const message = unwrap<FromHost>(e.data, this.id);
    // one hello, first: a frame that loads again part-way has lost its job
    if (!message || (message.type === 'hello') === this.greeted) return;
    if (message.type === 'hello') {
      this.greeted = true;
      this.stopWaiting();
    }
    this.hear(message);
  };
}
