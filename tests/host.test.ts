import { afterEach, describe, expect, it, vi } from 'vitest';
import { YES_KEY, serveFrame } from '../src/host';
import type { AdEvents } from '../src/playgama';
import type { Consent } from '../src/protocol';
import { hostPage, memory, settle } from './world';

afterEach(() => vi.unstubAllGlobals());

function serve(local = memory(), databases?: Parameters<typeof hostPage>[1]) {
  const page = hostPage(local, databases);
  const platform = {
    state: 'pending' as Consent, starts: 0, onChange: (): void => {},
    start(): void { platform.starts++; },
    say(state: Consent): void { platform.state = state; platform.onChange(); },
  };
  const source = {
    prepared: 0, asked: [] as AdEvents[],
    prepare(): void { source.prepared++; },
    request(on: AdEvents): void { source.asked.push(on); },
  };
  serveFrame({ gameOrigin: 'https://game.example', platform, source });
  return { ...page, platform, source, heard: () => page.said.map((m) => (m.type === 'consent' ? m.state : m.type)) };
}

/** As far as an ad that is ready. */
async function ready() {
  const h = serve();
  h.hear({ type: 'prepare', yes: 'a' });
  await settle();
  h.platform.say('granted');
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
    expect(h.source.prepared + h.source.asked.length).toBe(0);
    expect(h.heard()).toEqual(['hello', 'pending', state, 'none']);
  });

  it('a confirmation alone never leads to Playgama', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('granted');
    h.hear({ type: 'request' });
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    expect(h.source.prepared + h.source.asked.length).toBe(0);
    expect(h.platform.starts).toBe(1);
  });

  it('loads the SDK on a yes, and asks for one ad when told to', async () => {
    const h = serve();
    h.hear({ type: 'prepare', yes: 'a' });
    await settle();
    h.platform.say('granted');
    expect(h.source.prepared).toBeGreaterThan(0);
    expect(h.source.asked).toHaveLength(0);
    h.hear({ type: 'request' });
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

  it('what was stored for one yes is gone before the platform starts for another', async () => {
    const local = memory();
    local.setItem(YES_KEY, 'a');
    local.setItem('platform', 'granted');
    const same = serve(local);
    same.hear({ type: 'prepare', yes: 'a' });
    await settle();
    expect(local.getItem('platform')).toBe('granted');

    const other = serve(local);
    other.platform.start = () => void expect(local.getItem('platform')).toBeNull();
    other.hear({ type: 'prepare', yes: 'b' });
    await settle();
    expect([...local.data]).toEqual([[YES_KEY, 'b']]);
    expect.assertions(3);
  });

  it('a window answered after the player changed their mind in another tab does not count for the new yes', async () => {
    const h = serve();
    h.hear({ type: 'confirm', yes: 'a' });
    await settle();
    h.platform.say('asking');
    h.local.clear(); // the other tab's no, then its new yes
    h.local.setItem(YES_KEY, 'b');
    h.local.setItem('platform', 'granted'); // this window's late answer
    h.platform.say('granted');
    await settle();
    expect(h.heard()).toEqual(['hello', 'asking', 'none']);
    expect(h.local.data.size).toBe(0);
  });

  it('a no in another tab stops an ad under way', async () => {
    const h = await ready();
    h.local.clear();
    expect(h.source.asked[0]!.wanted()).toBe(false);
    h.hear({ type: 'show' });
    expect(h.show).not.toHaveBeenCalled();
  });

  it('what cannot be cleared is never relied on, nor said to be forgotten', async () => {
    const full = memory();
    full.setItem = () => { throw new Error('full'); };
    for (const page of [() => serve(memory(), new Map([['free', 'free'], ['open', 'blocked']])), () => serve(full)]) {
      const h = page();
      h.hear({ type: 'prepare', yes: 'a' });
      await settle();
      expect(h.platform.starts).toBe(0);
      expect(h.heard()).toEqual(['hello', 'none']);
    }
    const h = serve(memory(), new Map([['open', 'blocked']]));
    h.hear({ type: 'forget' });
    await settle();
    expect(h.heard()).toEqual(['hello', 'none']);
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
    expect(h.cookies).toEqual(['left=; Max-Age=0; Path=/']); // no Domain: the parent domain's cookies stay
    expect(h.platform.starts).toBe(0);
    expect(h.heard()).toEqual(['hello', 'forgotten']);
  });

  it('does nothing outside a frame', () => {
    const h = hostPage();
    (window as unknown as { parent: unknown }).parent = window;
    serveFrame({ gameOrigin: 'https://game.example', platform: null!, source: null! });
    expect(h.said).toEqual([]);
  });
});
