// Stand-ins for a preview that contacts nobody, and for a game's tests. They sit behind `Breaks` and never touch
// `__tcfapi` or a TC string, so nothing pretend can be taken for a real signal.
import type { Breaks, Consent, Interstitial, RequestOptions } from './frame';
import type { KeyValueStore } from './preference';

/** `slow` is ready too late for any sensible wait. */
export type PretendOutcome = 'fill' | 'none' | 'slow';

export interface PretendOptions {
  /** As for `BreakFrame`. */
  readonly yes: () => string | null;
  /** Where the test window keeps its answer, as a real platform would on its own host. */
  readonly storage: KeyValueStore | null;
  readonly key: string;
  readonly outcome: PretendOutcome;
  readonly words: { readonly consent: string; readonly refuse: string; readonly accept: string; readonly break: string; readonly close: string };
}

/** A test window and a test card in the game's own page. */
export class PretendBreaks implements Breaks {
  consent: Consent = 'none';

  constructor(private readonly options: PretendOptions) {}

  async confirm(signal?: AbortSignal): Promise<Consent> {
    const { yes, words } = this.options;
    const mine = yes();
    if (mine === null || signal?.aborted) return (this.consent = 'none');
    const kept = this.kept(mine);
    if (kept !== 'asking') return (this.consent = kept);
    this.consent = 'asking';
    const answer = await card('pretend-consent', words.consent, [[words.refuse, 'refused'], [words.accept, 'granted']], signal, () => yes() === mine);
    if (answer === null || yes() !== mine) return (this.consent = 'none');
    this.store((storage, key) => storage.setItem(key, `${mine} ${answer}`));
    // as on a real host, a yes counts only once it can be read back
    return (this.consent = answer === 'refused' || this.kept(mine) === 'granted' ? (answer as Consent) : 'none');
  }

  async request({ signal, when }: RequestOptions): Promise<Interstitial | null> {
    when?.catch(() => {}); // called off before anything waits for it
    const { yes, outcome, words } = this.options;
    const mine = yes();
    if (mine === null || signal.aborted) return null;
    this.consent = this.kept(mine);
    if (this.consent !== 'granted') return null;
    const wait = new Promise<void>((resolve) => setTimeout(resolve, outcome === 'slow' ? 20000 : 400));
    const aborted = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    try {
      await Promise.race([Promise.all([when, wait]), aborted]);
    } catch {
      return null;
    }
    const stands = (): boolean => {
      if (yes() === mine && this.kept(mine) === 'granted') return true;
      this.consent = 'none';
      return false;
    };
    if (!stands() || outcome === 'none') return null;
    return {
      show: async () => {
        if (!signal.aborted && stands()) await card('pretend-break', words.break, [[words.close, 'closed']], signal, stands);
      },
    };
  }

  async forget(): Promise<boolean> {
    this.consent = 'none';
    let gone = this.options.storage === null;
    this.store((storage, key) => {
      storage.removeItem(key);
      gone = storage.getItem(key) === null;
    });
    return gone;
  }

  private kept(yes: string): 'granted' | 'refused' | 'asking' {
    let value: string | null = null;
    this.store((storage, key) => (value = storage.getItem(key)));
    return value === `${yes} granted` ? 'granted' : value === `${yes} refused` ? 'refused' : 'asking';
  }

  private store(work: (storage: KeyValueStore, key: string) => void): void {
    try {
      if (this.options.storage) work(this.options.storage, this.options.key);
    } catch {
      /* full or blocked: asked again next time */
    }
  }
}

/** Every part played by a test: it records what the game asks for and answers when told to. */
export class ScriptedBreaks implements Breaks {
  consent: Consent = 'none';
  /** What `confirm` answers, or null to keep the window up until `answer` is called. */
  reply: Consent | null = 'granted';
  confirms = 0;
  forgets = 0;
  readonly requests: Array<{ readonly signal: AbortSignal; asked: boolean; shows: number; fill(): void; none(): void; close(): void }> = [];
  answer: (consent: Consent) => void = () => {};

  confirm(signal?: AbortSignal): Promise<Consent> {
    this.confirms++;
    return new Promise((resolve) => {
      this.answer = (consent) => resolve((this.consent = consent));
      this.consent = 'asking';
      signal?.addEventListener('abort', () => this.answer('none'));
      if (this.reply) this.answer(this.reply);
    });
  }

  request({ signal, when }: RequestOptions): Promise<Interstitial | null> {
    return new Promise((resolve) => {
      let gone: () => void = () => {};
      const end = (): void => {
        resolve(null);
        gone();
      };
      const request = {
        signal,
        asked: false,
        shows: 0,
        fill: () => resolve({
          show: () => new Promise((done) => {
            if (signal.aborted) return done();
            request.shows++;
            gone = done;
          }),
        }),
        none: end,
        close: end,
      };
      void Promise.resolve(when).then(() => (request.asked = !signal.aborted), end);
      signal.addEventListener('abort', end);
      this.requests.push(request);
    });
  }

  async forget(): Promise<boolean> {
    this.forgets++;
    this.consent = 'none';
    return true;
  }
}

/** A native modal dialog, so it opens above a game's own dialogs. Null when closed without a choice. Like the frame, it goes
 *  once the yes behind it no longer stands. */
function card(id: string, title: string, buttons: ReadonlyArray<readonly [label: string, value: string]>, signal: AbortSignal | undefined, stands: () => boolean): Promise<string | null> {
  const dialog = document.createElement('dialog');
  dialog.id = id;
  dialog.setAttribute('aria-label', title);
  dialog.style.cssText = 'box-sizing:border-box;width:100vw;height:100vh;max-width:none;max-height:none;border:0;padding:24px;'
    + 'display:grid;place-content:center;gap:16px;justify-items:center;background:#f4f1ff;color:#120d2b;'
    + 'font:700 20px system-ui,sans-serif;text-align:center';
  dialog.append(title);
  return new Promise((resolve) => {
    let chosen: string | null = null;
    for (const [label, value] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.style.cssText = 'min-width:200px;min-height:52px;font:inherit';
      button.addEventListener('click', () => {
        chosen = value;
        dialog.close();
      });
      dialog.append(button);
    }
    const close = (): void => dialog.close();
    signal?.addEventListener('abort', close);
    const watch = setInterval(() => { if (!stands()) close(); }, 500);
    dialog.addEventListener('close', () => {
      clearInterval(watch);
      signal?.removeEventListener('abort', close);
      dialog.remove();
      resolve(chosen);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}
