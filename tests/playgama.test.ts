import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlaygamaSource, type AdEvents } from '../src/playgama';
import { settle } from './world';

let scripts: Array<{ src: string; onerror: () => void }>;
let page: { pgAds?: unknown; pgAdsCallbacks?: Array<() => void> };

beforeEach(() => {
  scripts = [];
  page = {};
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', { createElement: () => ({}), head: { append: (s: (typeof scripts)[0]) => scripts.push(s) } });
});
afterEach(() => vi.unstubAllGlobals());

const make = (): PlaygamaSource => new PlaygamaSource({ clid: 'p_test', gameId: 'test-game' });

/** Plays the SDK's documented part. */
function arrive(request: () => Promise<unknown> = async () => new TestAd()): { init: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn> } {
  const sdk = { init: vi.fn(async () => {}), request: vi.fn(request) };
  page.pgAds = { init: sdk.init, requestOutOfPageAd: sdk.request };
  page.pgAdsCallbacks!.forEach((fn) => fn());
  return sdk;
}

class TestAd extends EventTarget {
  state = 'loading';
  show = vi.fn();
  to(event: string): void {
    this.dispatchEvent(new Event(event));
  }
}

function events(wanted = true): AdEvents & { heard: string[]; still: boolean; show: () => void } {
  const e = {
    heard: [] as string[], still: wanted, show: (): void => {},
    wanted: () => e.still,
    ready: (show: () => void) => { e.show = show; e.heard.push('ready'); },
    rendered: () => void e.heard.push('rendered'),
    closed: () => void e.heard.push('closed'),
    none: () => void e.heard.push('none'),
  };
  return e;
}

describe("Playgama's SDK", () => {
  it('is not fetched before it is wanted', async () => {
    const source = make();
    source.prepare(() => false);
    const on = events(false);
    source.request(on);
    await settle();
    expect(scripts).toHaveLength(0);
    expect(on.heard).toEqual(['none']);
  });

  it('loads once, starts once, and gives one interstitial', async () => {
    const source = make();
    source.prepare(() => true);
    const on = events();
    source.request(on);
    const ad = new TestAd();
    const sdk = arrive(async () => ad);
    await settle();
    expect(scripts.map((s) => s.src)).toEqual(['https://playgama.com/ads/v0.3.js?clid=p_test']);
    expect(sdk.init.mock.calls).toEqual([[{ gameId: 'test-game' }]]);
    expect(sdk.request.mock.calls).toEqual([['interstitial']]);
    ad.to('ready');
    ad.to('ready');
    on.show();
    ad.to('rendered');
    ad.to('closed');
    expect(ad.show).toHaveBeenCalledOnce();
    expect(on.heard).toEqual(['ready', 'rendered', 'closed']);
  });

  it('stops before the next step when it is no longer wanted', async () => {
    const on = events();
    make().request(on);
    on.still = false;
    const sdk = arrive();
    await settle();
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.request).not.toHaveBeenCalled();
    expect(on.heard).toEqual(['none']);
  });

  it('asks for nothing when consent goes in the instant between the start and the request', async () => {
    const source = make();
    for (let steps = 0; steps < 8; steps++) { // wherever in the queue the change lands
      const on = events();
      const asked: boolean[] = [];
      source.request(on);
      if (steps === 0) arrive();
      (page.pgAds as { requestOutOfPageAd: unknown }).requestOutOfPageAd = async () => { asked.push(on.still); return new TestAd(); };
      for (let i = 0; i < steps; i++) await Promise.resolve();
      on.still = false;
      await settle();
      expect(asked.filter((still) => !still), `after ${steps} steps`).toEqual([]);
    }
  });

  it('no fill, a refused request and a blocked script are all no ad', async () => {
    const empty = events();
    const ad = new TestAd();
    make().request(empty);
    arrive(async () => ad);
    await settle();
    ad.to('empty');
    expect(empty.heard).toEqual(['none']);

    const already = events();
    page = {};
    vi.stubGlobal('window', page);
    make().request(already);
    arrive(async () => Object.assign(new TestAd(), { state: 'empty' }));
    await settle();
    expect(already.heard).toEqual(['none']);

    const refused = events();
    page = {};
    vi.stubGlobal('window', page);
    make().request(refused);
    arrive(async () => { throw new Error('refused'); });
    await settle();
    expect(refused.heard).toEqual(['none']);

    const blocked = events();
    page = {};
    vi.stubGlobal('window', page);
    const source = make();
    source.request(blocked);
    scripts.at(-1)!.onerror();
    await settle();
    source.request(blocked);
    await settle();
    expect(blocked.heard).toEqual(['none', 'none']);
    expect(scripts).toHaveLength(4); // never fetched again
  });
});
