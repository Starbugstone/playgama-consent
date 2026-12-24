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
  /** Lets the consent platform ask the player, or confirm an answer it holds. Settles with its answer; never rejects. There
   *  is no time limit while its window is up: abort to end it. */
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
  /** The player's yes in force: an id that differs for every yes (`StoredPreference.yes`), or null. Read at every step, and
   *  whenever another tab stores something. */
  readonly yes: () => string | null;
  /** Puts the frame on the page at its final size. Moving it later would load it again. For all but `forget`, make the page
   *  behind it inert and give the frame the focus, until the job is over. */
  readonly mount: (frame: HTMLIFrameElement, purpose: Purpose) => void;
  /** The longest silence: a frame that does not load, a rule or a platform that says nothing, an ad that is asked for and does not
   *  come, or one that is shown and never draws. */
  readonly patienceMs: number;
}

/** After a silence, breaks go on without a frame for this long: a service that is down must not hold up every one of them. */
export const QUIET_MS = 10 * 60_000;

export class BreakFrame implements Breaks {
  consent: Consent = 'none';
  private current: Line | null = null;
  private readonly address: string;
  private quietUntil = 0;

  constructor(private readonly options: BreakFrameOptions) {
    this.address = new URL(options.url, window.location.href).href;
    const { protocol, hostname } = new URL(this.address);
    // the name, not only the origin: ports of one host share their cookies. A blob: or data: address has no name.
    if (!/^https?:$/.test(protocol) || hostname === window.location.hostname) throw new Error('The frame needs a host of its own');
  }

  confirm(signal?: AbortSignal): Promise<Consent> {
    this.consent = 'none';
    return new Promise((resolve) => {
      const yes = this.options.yes();
      if (yes === null || signal?.aborted) return resolve('none');
      let pending = false;
      const line = this.open('consent', yes, signal, (message) => {
        if (message.type === 'hello') {
          line.wait();
          line.say({ type: 'confirm', yes });
        } else if (message.type === 'none') {
          this.consent = 'none';
          line.close();
        } else if (message.type === 'consent') {
          if (message.state === 'none' && pending) this.quiet();
          pending = message.state === 'pending';
          this.consent = message.state;
          if (message.state === 'asking') line.stopWaiting();
          else if (message.state === 'pending') line.wait();
          else line.close();
        }
      }, () => {
        if (this.consent === 'granted') this.quietUntil = 0;
        if (this.consent === 'pending' || this.consent === 'asking' || this.options.yes() !== yes) this.consent = 'none';
        resolve(this.consent);
      });
    });
  }

  request({ signal, when }: RequestOptions): Promise<Interstitial | null> {
    return new Promise((resolve) => {
      const moment = Promise.resolve(when).then(() => true, () => false);
      const yes = this.options.yes();
      if (yes === null || signal.aborted || Date.now() < this.quietUntil) return resolve(null);
      let asked = false;
      let pending = false;
      let gone: () => void = () => {};
      let shown: Promise<void> | null = null;
      const show = (): Promise<void> => (shown ??= new Promise((done) => {
        if (line.closed) return done();
        gone = done;
        line.wait();
        line.say({ type: 'show' });
      }));
      const line = this.open('break', yes, signal, (message) => {
        if (message.type === 'hello') {
          line.wait();
          line.say({ type: 'prepare', yes });
          void moment.then((came) => {
            if (!came) return line.close();
            asked = true;
            line.wait();
            line.say({ type: 'request' });
          });
        } else if (message.type === 'consent') {
          this.consent = message.state;
          if (message.state === 'none' && pending) this.quiet(); // the platform was waited for, and gave up before we did
          pending = message.state === 'pending';
          if (message.state === 'granted') {
            if (!asked) line.stopWaiting(); // ready: the game's own moment may take as long as it likes
            line.say({ type: 'load', grant: message.grant }); // says nothing if the yes has ended meanwhile
          } else if (!asked) line.wait();
        } else if (message.type === 'ready') {
          line.stopWaiting();
          resolve({ show });
        }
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
      const line = this.open('forget', null, undefined, (message) => {
        if (message.type === 'hello') {
          line.wait();
          line.say({ type: 'forget' });
        } else {
          forgotten = message.type === 'forgotten';
          line.close();
        }
      }, () => resolve(forgotten));
    });
  }

  /** One frame at a time: a new job ends the one before. A job done for a `yes` ends as soon as that yes no longer stands. */
  private open(purpose: Purpose, yes: string | null, signal: AbortSignal | undefined, hear: (message: FromHost) => void, closed: () => void): Line {
    this.current?.close();
    const { mount, patienceMs } = this.options;
    const stands = (): boolean => yes === null || this.options.yes() === yes;
    return (this.current = new Line(this.address, (frame) => mount(frame, purpose), patienceMs, stands, signal, hear, closed, () => this.quiet()));
  }

  private quiet(): void {
    this.quietUntil = Date.now() + QUIET_MS;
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
  /** A yes can reach its end while an ad is up. */
  private readonly watch = setInterval(() => this.check(), 1000);

  constructor(
    url: string,
    mount: (frame: HTMLIFrameElement) => void,
    private readonly patienceMs: number,
    /** False once the player has changed their mind, here or in another tab. */
    private readonly stands: () => boolean,
    private readonly signal: AbortSignal | undefined,
    private readonly hear: (message: FromHost) => void,
    private readonly onClose: () => void,
    private readonly onSilence: () => void,
  ) {
    const address = new URL(url);
    this.origin = address.origin;
    address.hash = this.id;
    window.addEventListener('message', this.listen);
    window.addEventListener('storage', this.check); // another tab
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
    this.check();
    if (!this.closed) this.frame.contentWindow?.postMessage(wrap(this.id, message), this.origin);
  }

  /** Closes unless something is heard that stops the wait. */
  wait(): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => {
      this.onSilence();
      this.close();
    }, this.patienceMs);
  }

  stopWaiting(): void {
    clearTimeout(this.timer);
  }

  readonly close = (): void => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.watch);
    window.removeEventListener('message', this.listen);
    window.removeEventListener('storage', this.check);
    this.signal?.removeEventListener('abort', this.close);
    this.frame.remove();
    this.onClose();
  };

  private readonly check = (): void => {
    if (!this.stands()) this.close();
  };

  private readonly listen = (e: MessageEvent<unknown>): void => {
    if (e.source !== this.frame.contentWindow || e.origin !== this.origin) return;
    const message = unwrap<FromHost>(e.data, this.id);
    if (!message) return;
    this.check();
    if (this.closed) return;
    if (message.type === 'hello' && this.greeted) return this.close(); // it has loaded again and lost its job
    if (message.type !== 'hello' && !this.greeted) return;
    if (message.type === 'hello') {
      this.greeted = true;
      this.stopWaiting();
    }
    this.hear(message);
  };
}
