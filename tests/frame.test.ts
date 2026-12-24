import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BreakFrame, QUIET_MS, type Interstitial } from '../src/frame';
import { HOST, gamePage, settle } from './world';

let page: ReturnType<typeof gamePage>;
let yes: string | null;
let breaks: BreakFrame;
const PATIENCE = 4000;

beforeEach(() => {
  vi.useFakeTimers();
  page = gamePage();
  yes = 'a';
  breaks = new BreakFrame({ url: `${HOST}/`, yes: () => yes, mount: page.mount, patienceMs: PATIENCE });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const said = (i = 0): string[] => page.frames[i]!.said.map((m) => m.type);

function request(when?: Promise<unknown>) {
  const abort = new AbortController();
  const result: { ad?: Interstitial | null } = {};
  void breaks.request({ signal: abort.signal, ...(when && { when }) }).then((ad) => { result.ad = ad; });
  return { abort, result, frame: page.frames.at(-1)! };
}

async function readyAd() {
  const r = request();
  r.frame.hear({ type: 'hello' });
  await settle();
  r.frame.hear({ type: 'consent', state: 'granted', grant: 1 });
  r.frame.hear({ type: 'ready' });
  await settle();
  const shown = vi.fn();
  return { ...r, shown, show: () => void r.result.ad!.show().then(shown) };
}

describe('the frame', () => {
  it('refuses to share the game\'s host', () => {
    // another port is another origin, with the same cookies
    for (const url of ['/breaks', 'https://game.example:8443/breaks', 'blob:https://game.example/1', 'data:text/html,x', 'about:blank']) {
      expect(() => new BreakFrame({ url, yes: () => 'a', mount: page.mount, patienceMs: 1 })).toThrow('host of its own');
    }
  });

  it('is never created without a yes', async () => {
    yes = null;
    expect(await breaks.confirm()).toBe('none');
    expect(await breaks.request({ signal: new AbortController().signal })).toBeNull();
    yes = 'a';
    expect(await breaks.request({ signal: AbortSignal.abort() })).toBeNull();
    expect(page.frames).toHaveLength(0);
  });

  it('gives an ad, shows it, and is gone afterwards', async () => {
    const r = await readyAd();
    expect(r.frame.said).toEqual([
      expect.objectContaining({ type: 'prepare', yes: 'a' }), expect.objectContaining({ type: 'request' }), expect.objectContaining({ type: 'load', grant: 1 }),
    ]);
    r.show();
    r.frame.hear({ type: 'rendered' });
    await vi.advanceTimersByTimeAsync(PATIENCE * 10); // an ad may last
    expect(r.shown).not.toHaveBeenCalled();
    r.frame.hear({ type: 'closed' });
    await settle();
    expect(r.shown).toHaveBeenCalledOnce();
    expect(r.frame.removed).toBe(true);
    expect(page.listening()).toBe(0);
  });

  it('gets ready first and asks for the ad at the moment the game gives', async () => {
    let now: () => void = () => {};
    const r = request(new Promise<void>((resolve) => { now = resolve; }));
    r.frame.hear({ type: 'hello' });
    r.frame.hear({ type: 'consent', state: 'granted', grant: 1 });
    await vi.advanceTimersByTimeAsync(PATIENCE * 2);
    expect(said()).toEqual(['prepare', 'load']);
    now();
    await settle();
    expect(said()).toEqual(['prepare', 'load', 'request']);
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(r.result.ad).toBeNull(); // asked for, and nothing came
  });

  it('lets the host contact the ad service only on a grant, and while the yes still stands', async () => {
    const r = request();
    r.frame.hear({ type: 'hello' });
    r.frame.hear({ type: 'consent', state: 'pending' });
    await settle();
    expect(said()).toEqual(['prepare', 'request']);
    yes = null; // it ended while the host was checking
    r.frame.hear({ type: 'consent', state: 'granted', grant: 1 });
    await settle();
    expect(said()).toEqual(['prepare', 'request']);
    expect(r.result.ad).toBeNull();
  });

  it('a host that never gets ready is given up, however late the game wants the ad', async () => {
    for (const state of [null, 'pending'] as const) {
      const r = request(new Promise(() => {}));
      r.frame.hear({ type: 'hello' });
      if (state) r.frame.hear({ type: 'consent', state });
      await vi.advanceTimersByTimeAsync(PATIENCE);
      expect(r.result.ad).toBeNull();
      expect(r.frame.removed).toBe(true);
      await vi.advanceTimersByTimeAsync(QUIET_MS);
    }
    expect(page.frames).toHaveLength(2);
  });

  it('a moment that is called off before the frame has loaded is no ad, and no stray error', async () => {
    const r = request(Promise.reject(new Error('called off')));
    vi.useRealTimers();
    await new Promise((done) => setTimeout(done, 5)); // an unhandled rejection would fail the run here
    r.frame.hear({ type: 'hello' });
    await settle();
    expect(r.result.ad).toBeNull();
    expect(said()).toEqual(['prepare']);
    expect(await breaks.request({ signal: AbortSignal.abort(), when: Promise.reject(new Error('called off')) })).toBeNull();
    yes = null;
    expect(await breaks.request({ signal: new AbortController().signal, when: Promise.reject(new Error('called off')) })).toBeNull();
    await new Promise((done) => setTimeout(done, 5));
  });

  it('a yes that reaches its end takes the ad off the screen', async () => {
    const r = await readyAd();
    r.show();
    r.frame.hear({ type: 'rendered' });
    yes = null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.shown).toHaveBeenCalledOnce();
    expect(r.frame.removed).toBe(true);
  });

  it('listens only to its own frame, origin and job', async () => {
    const r = await readyAd();
    r.show();
    for (const wrong of [{ origin: 'https://evil.example' }, { source: {} }, { id: 'other' }]) r.frame.hear({ type: 'closed' }, wrong);
    await settle();
    expect(r.shown).not.toHaveBeenCalled();
  });

  it('hears nothing before hello, and ends the job of a frame that loads again', async () => {
    const r = request();
    r.frame.hear({ type: 'ready' });
    await settle();
    expect(r.result.ad).toBeUndefined();
    r.frame.hear({ type: 'hello' });
    await settle();
    r.frame.hear({ type: 'hello' });
    await settle();
    expect(said()).toEqual(['prepare', 'request']);
    expect(r.result.ad).toBeNull();
    const consent = breaks.confirm();
    page.frames[1]!.hear({ type: 'hello' });
    page.frames[1]!.hear({ type: 'consent', state: 'asking' });
    page.frames[1]!.hear({ type: 'hello' });
    expect(await consent).toBe('none');
  });

  it.each(['before hello', 'before the ad', 'on screen'])('aborting %s ends it at once, and late words change nothing', async (moment) => {
    const r = moment === 'on screen' ? await readyAd() : request();
    const shown = vi.fn();
    if (moment === 'before the ad') r.frame.hear({ type: 'hello' });
    if (moment === 'on screen') void r.result.ad!.show().then(shown);
    r.abort.abort();
    await settle();
    expect(r.frame.removed).toBe(true);
    if (moment === 'on screen') expect(shown).toHaveBeenCalledOnce();
    else expect(r.result.ad).toBeNull();
    const before = said().length;
    r.frame.hear({ type: 'ready' });
    await settle();
    expect(said()).toHaveLength(before);
    expect(page.listening()).toBe(0);
  });

  it('an ad aborted before it is shown never shows', async () => {
    const r = await readyAd();
    r.abort.abort();
    r.show();
    await settle();
    expect(r.shown).toHaveBeenCalledOnce();
    expect(said()).not.toContain('show');
  });

  it.each([null, 'b'])('a yes that changes to %s in another tab stops every later step', async (now) => {
    const early = request();
    yes = now;
    early.frame.hear({ type: 'hello' });
    await settle();
    expect(early.result.ad).toBeNull();
    expect(said()).toEqual([]);

    yes = 'a';
    const late = await readyAd();
    yes = now;
    late.show();
    await settle();
    expect(late.shown).toHaveBeenCalledOnce();
    expect(said(1)).not.toContain('show');
  });

  it('a no in another tab ends the job at once: while preparing, while an ad waits, and with one on screen', async () => {
    const preparing = request();
    preparing.frame.hear({ type: 'hello' });
    yes = 'b';
    page.otherTab();
    await settle();
    expect(preparing.result.ad).toBeNull();
    for (const moment of ['waiting', 'on screen']) {
      yes = 'a';
      const r = await readyAd();
      if (moment === 'on screen') {
        r.show();
        r.frame.hear({ type: 'rendered' });
      }
      page.otherTab(); // something else was stored
      expect(r.frame.removed).toBe(false);
      yes = null;
      page.otherTab();
      await settle();
      expect(r.frame.removed).toBe(true);
      if (moment === 'on screen') expect(r.shown).toHaveBeenCalledOnce();
    }
    expect(page.listening()).toBe(0);
  });

  it('no fill is no ad', async () => {
    const r = request();
    r.frame.hear({ type: 'hello' });
    r.frame.hear({ type: 'none' });
    await settle();
    expect(r.result.ad).toBeNull();
    expect(r.frame.removed).toBe(true);
  });

  it('a silent host, and a shown ad that never draws, are given up', async () => {
    const silent = request();
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(silent.result.ad).toBeNull();

    await vi.advanceTimersByTimeAsync(QUIET_MS);
    const quiet = request();
    quiet.frame.hear({ type: 'hello' });
    await settle();
    quiet.frame.hear({ type: 'consent', state: 'granted', grant: 1 });
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(quiet.result.ad).toBeNull();

    await vi.advanceTimersByTimeAsync(QUIET_MS);
    const r = await readyAd();
    await vi.advanceTimersByTimeAsync(PATIENCE * 2); // the game may take its time
    r.show();
    await vi.advanceTimersByTimeAsync(PATIENCE - 1);
    expect(r.shown).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.shown).toHaveBeenCalledOnce();
  });

  it('after a silence the next breaks do not wait, until some time has passed or the player confirms', async () => {
    const next = async (): Promise<number> => {
      const before = page.frames.length;
      const r = request();
      await settle();
      if (page.frames.length === before) expect(r.result.ad).toBeNull();
      r.abort.abort();
      return page.frames.length - before;
    };
    request();
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(await next()).toBe(0);
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1);
    expect(await next()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(await next()).toBe(1);

    void breaks.confirm(); // a press may always ask, and its silence counts as well
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(await next()).toBe(0);
    void breaks.confirm();
    const frame = page.frames.at(-1)!;
    frame.hear({ type: 'hello' });
    frame.hear({ type: 'consent', state: 'granted', grant: 1 });
    expect(await next()).toBe(1);

    const empty = request();
    empty.frame.hear({ type: 'hello' });
    empty.frame.hear({ type: 'none' });
    expect(await next(), 'no ad this time is not a silence').toBe(1);

    const failed = request();
    failed.frame.hear({ type: 'hello' });
    failed.frame.hear({ type: 'consent', state: 'pending' });
    failed.frame.hear({ type: 'consent', state: 'none' });
    failed.frame.hear({ type: 'none' });
    expect(await next(), 'a platform that gave up is one').toBe(0);

    await vi.advanceTimersByTimeAsync(QUIET_MS);
    void breaks.confirm();
    page.frames.at(-1)!.hear({ type: 'hello' });
    page.frames.at(-1)!.hear({ type: 'consent', state: 'pending' });
    void breaks.confirm(AbortSignal.abort()); // changes nothing for the one under way
    page.frames.at(-1)!.hear({ type: 'consent', state: 'none' });
    expect(await next(), 'also when it was asked to confirm').toBe(0);

    await vi.advanceTimersByTimeAsync(QUIET_MS);
    for (const job of ['break', 'consent']) { // a rule that says no, or doesn't know yet, has not kept anybody waiting
      if (job === 'break') request();
      else void breaks.confirm();
      page.frames.at(-1)!.hear({ type: 'hello' });
      page.frames.at(-1)!.hear({ type: 'consent', state: 'none' });
      page.frames.at(-1)!.hear({ type: 'none' });
      expect(await next()).toBe(1);
    }
  });

  it('a new job ends the one before', async () => {
    const r = request();
    void breaks.confirm();
    await settle();
    expect(r.result.ad).toBeNull();
    expect(page.frames.map((f) => f.removed)).toEqual([true, false]);
  });
});

describe('asking for consent', () => {
  async function confirm() {
    const result: { consent?: string } = {};
    const abort = new AbortController();
    void breaks.confirm(abort.signal).then((c) => { result.consent = c; });
    const frame = page.frames.at(-1)!;
    frame.hear({ type: 'hello' });
    await settle();
    return { result, abort, frame };
  }

  it.each(['granted', 'refused', 'none'] as const)('settles with %s', async (state) => {
    const c = await confirm();
    expect(c.frame.said).toEqual([expect.objectContaining({ type: 'confirm', yes: 'a' })]);
    c.frame.hear({ type: 'consent', state: 'asking' });
    await vi.advanceTimersByTimeAsync(PATIENCE * 100); // the player reads
    c.frame.hear({ type: 'consent', state: 'pending' });
    expect(c.result.consent).toBeUndefined();
    c.frame.hear(state === 'granted' ? { type: 'consent', state, grant: 1 } : { type: 'consent', state });
    await settle();
    expect(c.result.consent).toBe(state);
    expect(breaks.consent).toBe(state);
    expect(c.frame.removed).toBe(true);
  });

  it('gives up on a platform that shows nothing, also after its window', async () => {
    const quiet = await confirm();
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(quiet.result.consent).toBe('none');
    const failed = await confirm();
    failed.frame.hear({ type: 'none' });
    await settle();
    expect(failed.result.consent).toBe('none');
    const after = await confirm();
    after.frame.hear({ type: 'consent', state: 'asking' });
    after.frame.hear({ type: 'consent', state: 'pending' });
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(after.result.consent).toBe('none');
  });

  it('does not count for a yes withdrawn meanwhile, nor when the game stops waiting', async () => {
    const c = await confirm();
    yes = null;
    c.frame.hear({ type: 'consent', state: 'granted', grant: 1 });
    await settle();
    expect(c.result.consent).toBe('none');
    yes = 'a';
    const d = await confirm();
    d.frame.hear({ type: 'consent', state: 'asking' });
    d.abort.abort();
    await settle();
    expect(d.result.consent).toBe('none');
  });

  it('a request tells the game when the platform needs to ask', async () => {
    const r = request();
    r.frame.hear({ type: 'hello' });
    r.frame.hear({ type: 'consent', state: 'asking' });
    r.frame.hear({ type: 'none' });
    await settle();
    expect(r.result.ad).toBeNull();
    expect(breaks.consent).toBe('asking');
  });
});

describe('forgetting', () => {
  it('says whether the host has done it', async () => {
    const done = breaks.forget();
    page.frames[0]!.hear({ type: 'hello' });
    page.frames[0]!.hear({ type: 'forgotten' });
    expect(await done).toBe(true);
    expect(said()).toEqual(['forget']);
    const failed = breaks.forget();
    page.frames[1]!.hear({ type: 'hello' });
    page.frames[1]!.hear({ type: 'none' });
    expect(await failed).toBe(false);
    const silent = breaks.forget();
    await vi.advanceTimersByTimeAsync(PATIENCE);
    expect(await silent).toBe(false);
  });
});
