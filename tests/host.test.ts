import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECK_MS, CHECKS_PAUSED, ENDED_KEY, GRANTED_KEY, PlaygamaSource, REFUSED_KEY, TcfPlatform, serveFrame, type ConsentPlatform, type HostOptions } from '../src/host';
import type { AdEvents } from '../src/playgama';
import type { Consent } from '../src/protocol';
import { hostPage, memory, settle } from './world';

afterEach(() => vi.unstubAllGlobals());

function serve(local = memory(), databases?: Parameters<typeof hostPage>[1], eligible: HostOptions['eligible'] = () => true) {
  const page = hostPage(local, databases);
  const platform = {
    signal: 'own' as const, state: 'pending' as Consent, answered: false, starts: 0, onChange: (): void => {},
    start(): void { platform.starts++; },
    say(state: Consent, answered = false): void { Object.assign(platform, { state, answered }); platform.onChange(); },
  };
  const source = {
    accepts: ['own'] as const, prepared: 0, asked: [] as AdEvents[],
    prepare(): void { source.prepared++; },
    request(on: AdEvents): void { source.asked.push(on); },
  };
  serveFrame({ gameOrigin: 'https://game.example', eligible, platform, source });
  /** The game answers the last grant, or an earlier one. */
  const load = (grant = page.said.reduce((n, m) => (m.type === 'consent' && m.state === 'granted' ? m.grant : n), 1)): void => page.hear({ type: 'load', grant });
  return { ...page, platform, source, load, heard: () => page.said.map((m) => (m.type === 'consent' ? m.state : m.type)) };
}

const tcf = () => new TcfPlatform({ snippet: () => {}, playgama: async () => null });
const playgama = () => new PlaygamaSource({ clid: 'public', gameId: 'game' });

/** A host where the platform has asked for the yes `a`, and was told yes. */
const agreed = () => {
  const local = memory();
  local.setItem(GRANTED_KEY, 'a');
  return local;
};

/** As far as an ad that is ready. */
async function ready() {
  const h = serve(agreed());
  h.hear({ type: 'prepare', yes: 'a' });
  await settle();
  h.platform.say('granted');
  h.load();
  h.hear({ type: 'request' });
  const show = vi.fn();
  h.source.asked[0]!.ready(show);
  return { ...h, show };
}

describe('the ad host', () => {
  it('starts nothing by itself', async () => {
    const h = serve();
    await settle();
    expect(h.heard()).toEqual(['hello']);
    expect(h.platform.starts).toBe(0);
  });

  it.each([{ origin: 'https://other.example' }, { source: {} }, { id: 'other' }])('obeys only its own game: %o', async (wrong) => {
    const h = serve();
    h.hear({ type: 'prepare', yes: 'a' }, wrong);
    h.hear({ type: 'request' }, wrong);
    h.hear({ type: 'forget' }, wrong);
    await settle();
    expect(h.platform.starts).toBe(0);
    expect(h.heard()).toEqual(['hello']);
  });

  it.each<Consent>(['refused', 'none', 'asking'])('Playgama is never touched when the platform says %s', async (state) => {
    const h = serve();
    h.hear({ type: 'prepare', yes: 'a' });
    h.hear({ type: 'request' });
    await settle();
    h.platform.say('pending');
    h.platform.say(state);
    h.load();
    expect(h.source.prepared + h.source.asked.length).toBe(0);
    expect(h.heard()).toEqual(['hello', 'pending', state, 'none']);
  });

  it('a confirmation alone never leads to Playgama', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('granted');
    h.load();
    h.hear({ type: 'request' });
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    expect(h.source.prepared + h.source.asked.length).toBe(0);
    expect(h.platform.starts).toBe(1);
  });

  it('loads the SDK on a yes that the game confirms, and asks for one ad when told to', async () => {
    const h = serve(agreed());
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    h.platform.say('granted');
    h.hear({ type: 'request' });
    expect(h.source.prepared + h.source.asked.length, 'the game has not confirmed its yes').toBe(0);
    h.load();
    expect(h.source.prepared).toBeGreaterThan(0);
    h.hear({ type: 'request' });
    expect(h.source.asked).toHaveLength(1);
    expect(h.source.asked[0]!.wanted()).toBe(true);
    h.platform.say('pending');
    expect(h.source.asked[0]!.wanted()).toBe(false);
  });

  it('shows once, when told to', async () => {
    const h = await ready();
    expect(h.show).not.toHaveBeenCalled();
    h.hear({ type: 'show' });
    h.hear({ type: 'show' });
    expect(h.show).toHaveBeenCalledOnce();
    h.source.asked[0]!.rendered();
    h.source.asked[0]!.closed();
    expect(h.heard()).toEqual(['hello', 'granted', 'ready', 'rendered', 'closed']);
  });

  it('a consent withdrawn while the ad waits means no ad', async () => {
    const h = await ready();
    h.platform.say('refused');
    h.hear({ type: 'show' });
    expect(h.show).not.toHaveBeenCalled();
    expect(h.heard()).toContain('none');
  });

  it('an ad that fails to show is no ad', async () => {
    const h = await ready();
    h.show.mockImplementation(() => { throw new Error(); });
    h.hear({ type: 'show' });
    expect(h.heard().at(-1)).toBe('none');
  });

  it('a grant counts only when the platform asked here for the same yes', async () => {
    const h = serve();
    h.local.setItem('platform', 'old');
    h.platform.start = () => void expect(h.local.data.size, 'cleared first, so that it asks').toBe(0);
    h.hear({ type: 'confirm', yes: 'b' });
    await settle();
    h.platform.say('asking');
    h.platform.say('pending');
    h.platform.say('granted', true);
    expect(h.heard()).toEqual(['hello', 'asking', 'pending', 'granted']);
    expect([...h.local.data]).toEqual([[GRANTED_KEY, 'b']]);

    const later = serve(h.local);
    later.hear({ type: 'prepare', yes: 'b' });
    await settle();
    later.platform.say('granted');
    later.load();
    expect(later.source.prepared).toBe(1);
    expect(h.local.data.size).toBe(1);
  });

  it.each(['confirm', 'prepare'] as const)('a platform that grants a new yes without asking is not believed: %s', async (type) => {
    // it kept an old answer somewhere this host cannot clear: the parent domain, this tab's session, its own servers
    const h = serve(agreed());
    h.hear({ type, yes: 'b' });
    h.load();
    h.hear({ type: 'request' });
    await settle();
    h.platform.say('granted');
    expect(h.heard().slice(0, 2)).toEqual(['hello', 'none']);
    expect(h.source.prepared + h.source.asked.length).toBe(0);
  });

  it('a platform that opens its window, then falls back on an old answer, is not believed either', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('asking');
    h.platform.say('granted');
    expect(h.heard()).toEqual(['hello', 'asking', 'none']);
    expect(h.local.data.size).toBe(0);
  });

  it('a window answered late, for a yes that no longer stands, does not count for the new one', async () => {
    const late = serve();
    late.hear({ type: 'confirm', yes: 'a' });
    await settle();
    late.platform.say('asking');
    late.platform.say('granted', true);
    const now = serve(late.local);
    now.hear({ type: 'prepare', yes: 'b' });
    await settle();
    now.platform.say('granted');
    now.load();
    expect(now.source.prepared).toBe(0);
  });

  it('a no in another tab stops an ad under way', async () => {
    const h = await ready();
    h.local.clear();
    expect(h.source.asked[0]!.wanted()).toBe(false);
    h.hear({ type: 'show' });
    expect(h.show).not.toHaveBeenCalled();
  });

  it('when another tab clears this host, a waiting ad is taken away at once', async () => {
    const h = await ready();
    h.otherTab(); // something else was stored
    expect(h.heard().at(-1)).toBe('ready');
    h.local.clear();
    h.otherTab();
    expect(h.heard().at(-1)).toBe('none');
  });

  it('a platform that checks its answer again needs a new word from the game, and the SDK is prepared once', async () => {
    const h = serve(agreed());
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    h.platform.say('granted');
    h.load();
    expect(h.source.prepared).toBe(1);
    h.platform.say('pending');
    h.hear({ type: 'request' });
    h.platform.say('granted');
    h.load(1); // late, for the grant before
    expect(h.source.asked).toHaveLength(0);
    h.load(2);
    expect([h.source.prepared, h.source.asked.length]).toEqual([1, 1]);
    expect(h.heard()).toEqual(['hello', 'granted', 'pending', 'granted']);
    expect(h.source.asked[0]!.wanted()).toBe(true);
    h.platform.say('pending');
    h.platform.say('granted');
    expect(h.source.asked[0]!.wanted(), 'work under way waits for the word too').toBe(false);
    h.load(3);
    expect(h.source.asked[0]!.wanted()).toBe(true);
  });

  it('an ad on screen outlasts a short second look by the platform, and not one that never ends', async () => {
    vi.useFakeTimers();
    try {
      const h = await ready();
      h.hear({ type: 'show' });
      h.platform.say('pending');
      vi.advanceTimersByTime(CHECK_MS * CHECKS_PAUSED - 1);
      h.platform.say('granted');
      vi.advanceTimersByTime(CHECK_MS * CHECKS_PAUSED);
      expect(h.heard()).not.toContain('none');
      h.platform.say('pending');
      vi.advanceTimersByTime(CHECK_MS * CHECKS_PAUSED);
      expect(h.heard().at(-1)).toBe('none');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<Consent>(['refused', 'none', 'asking'])('a job that hears %s is over, whatever the platform says next', async (state) => {
    const h = serve(agreed());
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    h.platform.say('granted');
    h.platform.say(state);
    h.platform.say('granted', true);
    h.load();
    h.hear({ type: 'request' });
    expect(h.source.prepared + h.source.asked.length).toBe(0);
    expect(h.heard()).toEqual(['hello', 'granted', state, 'none']);
  });

  it('a grant that reaches its end while an ad waits or shows ends the job by itself', async () => {
    vi.useFakeTimers();
    try {
      const h = await ready();
      vi.advanceTimersByTime(CHECK_MS * 5);
      expect(h.heard().at(-1)).toBe('ready');
      h.platform.state = 'none'; // it says so when asked, and tells nobody
      vi.advanceTimersByTime(CHECK_MS);
      expect(h.heard().at(-1)).toBe('none');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a rule that says no ends a window still open in another tab, and its late answer is not kept', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('asking');
    h.otherTab(ENDED_KEY, 'other');
    h.platform.say('granted', true);
    expect(h.heard()).toEqual(['hello', 'asking', 'none']);
    expect(h.local.data.size).toBe(0);
  });

  it('tells the other tabs when the rule says no, also when the storage was full', async () => {
    const local = memory();
    local.setItem('filler', 'x');
    const h = serve(local, undefined, () => false);
    const write = local.setItem;
    const set = vi.spyOn(local, 'setItem').mockImplementation((key, value) => {
      if (local.data.size) throw new Error('full');
      write(key, value);
    });
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    expect(set.mock.results.map((r) => r.type)).toEqual(['return']);
    expect(set.mock.calls).toEqual([[ENDED_KEY, 'job']]);
    expect(h.local.data.size).toBe(0);
  });

  it.each(['at once', 'after a grant'])('a refusal that the platform learns of by itself, %s, ends the ad waiting in another tab', async (when) => {
    const h = await ready();
    const other = serve(h.local);
    other.hear({ type: 'prepare', yes: 'a' });
    await settle();
    if (when === 'after a grant') other.platform.say('granted');
    other.platform.say('refused');
    expect([...h.local.data]).toEqual([[REFUSED_KEY, 'a']]);
    expect(h.source.asked[0]!.wanted()).toBe(false);
  });

  it('a refusal counts although the storage would not let go of the grant', async () => {
    const h = await ready();
    h.local.removeItem = () => {};
    const other = serve(h.local);
    other.hear({ type: 'prepare', yes: 'a' });
    await settle();
    other.platform.say('granted');
    other.platform.say('refused');
    expect(h.local.getItem(GRANTED_KEY)).toBe('a');
    expect(h.source.asked[0]!.wanted()).toBe(false);
    const later = serve(h.local);
    later.hear({ type: 'prepare', yes: 'a' });
    await settle();
    later.platform.say('granted');
    later.load();
    expect(later.source.prepared).toBe(0);
    const again = serve(h.local); // nor does an answer in the window count while the old no is stuck
    again.hear({ type: 'confirm', yes: 'a' });
    await settle();
    again.platform.say('granted', true);
    expect(again.heard()).toEqual(['hello', 'none']);
  });

  it('a refusal for an older yes leaves the grant for a newer one alone', async () => {
    const h = serve(agreed());
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    h.local.setItem(GRANTED_KEY, 'b');
    h.platform.say('refused');
    expect([...h.local.data]).toEqual([[GRANTED_KEY, 'b']]);
  });

  it('a no in the window is kept for the same yes, counts for nothing else, and goes with a new yes', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('refused', true);
    h.local.setItem('platform', 'refused');
    expect(h.local.getItem(REFUSED_KEY)).toBe('a');

    const same = serve(h.local);
    same.hear({ type: 'prepare', yes: 'a' });
    await settle();
    expect(h.local.getItem('platform')).toBe('refused');
    same.platform.say('granted'); // out of nowhere
    expect(same.heard()).toEqual(['hello', 'none', 'none']);

    const next = serve(h.local);
    next.hear({ type: 'confirm', yes: 'b' });
    await settle();
    expect(h.local.data.size).toBe(0);
  });

  it('what is left from another yes and cannot be cleared stops the job', async () => {
    const h = serve(memory(), new Map([['open', 'blocked']]));
    h.hear({ type: 'confirm', yes: 'b' });
    await settle();
    expect(h.platform.starts).toBe(0);
    expect(h.heard()).toEqual(['hello', 'none', 'none']);
  });

  it('without storage no grant counts', async () => {
    const full = memory();
    full.setItem = () => { throw new Error('full'); };
    const h = serve(full);
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('asking');
    h.platform.say('granted', true);
    expect(h.heard()).toEqual(['hello', 'asking', 'none']);
  });

  it('a clearing that failed is not said to be done', async () => {
    const h = serve(memory(), new Map([['free', 'free'], ['open', 'blocked']]));
    h.hear({ type: 'forget' });
    await settle();
    expect(h.heard()).toEqual(['hello', 'none']);
  });

  it('a storage that ignores the clearing is not said to be cleared, and no new question is built on it', async () => {
    const stuck = memory();
    stuck.setItem('sdk', '1');
    stuck.clear = () => {};
    const h = serve(stuck);
    h.hear({ type: 'forget' });
    await settle();
    expect(h.heard()).toEqual(['hello', 'none']);
    const next = serve(stuck);
    next.hear({ type: 'confirm', yes: 'b' });
    await settle();
    expect(next.platform.starts).toBe(0);
  });

  it('forgets everything on its own host, and starts nothing for it', async () => {
    const databases = new Map<string, 'free' | 'blocked'>();
    const h = serve(memory(), databases);
    h.local.setItem('anything', '1');
    databases.set('x', 'free');
    h.hear({ type: 'forget' });
    await settle();
    expect(databases.size).toBe(0);
    expect(h.local.data.size).toBe(0);
    expect(h.cookies).toEqual(['left=; Max-Age=0; Path=/; Secure; SameSite=None', 'left=; Max-Age=0; Path=/; Secure; SameSite=None; Partitioned']); // no Domain
    expect(h.platform.starts).toBe(0);
    expect(h.heard()).toEqual(['hello', 'forgotten']);
  });

  it('does nothing outside a frame', () => {
    const h = hostPage();
    (window as unknown as { parent: unknown }).parent = window;
    serveFrame({ gameOrigin: 'https://game.example', eligible: () => true, platform: tcf(), source: playgama() });
    expect(h.said).toEqual([]);
  });

  it.each<[string, HostOptions['eligible']]>([
    ['no', () => false], ['not known', () => null], ['not known yet', async () => null], ['something else', () => 'yes' as never],
    ['a failure', () => { throw new Error(); }], ['a late failure', () => Promise.reject(new Error())],
  ])('nobody is asked, and nothing is loaded, when the rule for who may see ads says: %s', async (_, eligible) => {
    for (const type of ['confirm', 'prepare'] as const) {
      const h = serve(agreed(), undefined, eligible);
      h.platform.state = 'granted'; // even one that remembers a yes at once
      h.hear({ type, yes: 'a' });
      h.load();
      h.hear({ type: 'request' });
      await settle();
      expect(h.platform.starts + h.source.prepared + h.source.asked.length).toBe(0);
      expect(h.heard()).toEqual(['hello', 'none', 'none']);
    }
  });

  it('a player who may no longer see ads leaves nothing behind, while a rule that failed clears nothing', async () => {
    const left = async (eligible: HostOptions['eligible']) => {
      const h = serve(agreed(), undefined, eligible);
      h.hear({ type: 'prepare', yes: 'a' });
      await settle();
      return h.local.data.size;
    };
    expect(await left(() => false)).toBe(0);
    expect(await left(() => null)).toBe(1);
  });

  it('waits for the rule, and asks it again for every job', async () => {
    let tell = (_: boolean): void => {};
    const rule = vi.fn(() => new Promise<boolean>((resolve) => { tell = resolve; }));
    const h = serve(agreed(), undefined, rule);
    h.hear({ type: 'prepare', yes: 'a' });
    h.platform.state = 'granted';
    h.load();
    h.hear({ type: 'request' });
    h.platform.onChange();
    await settle();
    expect(h.platform.starts + h.source.prepared + h.source.asked.length).toBe(0);
    tell(true);
    await settle();
    expect(h.platform.starts).toBe(1);
    const next = serve(h.local, undefined, rule);
    next.hear({ type: 'prepare', yes: 'a' });
    expect(rule).toHaveBeenCalledTimes(2);
  });

  it('will not start without a rule for who may see ads', () => {
    hostPage();
    expect(() => serveFrame({ gameOrigin: 'https://game.example', platform: tcf(), source: playgama() } as unknown as HostOptions)).toThrow('rule');
  });

  it("Playgama's SDK takes a certified platform's signal, and never our own window's", () => {
    hostPage();
    const own = { signal: 'own', state: 'granted', answered: true, onChange: () => {}, start: () => {} } satisfies ConsentPlatform;
    expect(() => serveFrame({ gameOrigin: 'https://game.example', eligible: () => true, platform: own, source: playgama() })).toThrow('own');
    expect(() => serveFrame({ gameOrigin: 'https://game.example', eligible: () => true, platform: tcf(), source: playgama() })).not.toThrow();
  });
});
