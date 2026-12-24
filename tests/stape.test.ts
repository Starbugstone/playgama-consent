// Stape's side is played by objects shaped like the ones in its documentation. No real answer of a real player is in here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serveFrame, type AdSource } from '../src/host';
import type { ConsentPlatform } from '../src/platform';
import type { Consent } from '../src/protocol';
import { STAPE_COOKIES, STAPE_PATIENCE_MS, StapePlatform, stapeAnswer, type StapeDecision, type StapePlatformOptions } from '../src/stape';
import { STRING_LASTS_MS, type TcData } from '../src/tcf';
import { NOW, bin, core, shown, vendorBits } from './tc';
import { hostPage, settle } from './world';

/** Stape's own example of a decision, for a player asked under GDPR with TCF. */
const decided = (more: StapeDecision = {}): StapeDecision & Record<string, unknown> => ({
  categories: { necessary: true, marketing: true }, source: 'user', regulation: 'gdpr', model: 'blocking-consent', tcf: true,
  postureEpoch: 1, decision: 'granted', timestamp: NOW, gpcAtDecision: false, ...more,
});
const first = decided({ source: 'implied', decision: 'denied' });
const NOBODY = '0'.repeat(17);

function tc(more: TcData = {}, { cmp = 506, consents = [7, 9], seen = [7, 9, 11], rules = bin(0, 12), purposes = [1, 2, 7], oneLeftOut = false, ownTexts = false, updated = NOW } = {}): TcData {
  return {
    tcString: `${core({ cmp, purposes, oneLeftOut, ownTexts, updated, tail: `${vendorBits(...consents)}${NOBODY}${rules}` })}.${shown(...seen)}`,
    cmpId: cmp, gdprApplies: true, isServiceSpecific: true, cmpStatus: 'loaded', eventStatus: 'useractioncomplete',
    purpose: { consents: Object.fromEntries(purposes.map((p) => [p, true])) },
    vendor: { consents: Object.fromEntries(consents.map((v) => [v, true])) }, ...more,
  };
}

describe('what Stape and its string say together', () => {
  const answer = (d = decided(), t = tc(), vendors = [7, 9]): string => stapeAnswer(d, t, vendors, NOW);

  it('is a yes when every part agrees', () => {
    expect(answer()).toBe('granted');
    expect(answer(undefined, tc({}, { consents: [], seen: [11] }), [])).toBe('granted');
  });

  it.each<[string, StapeDecision]>([
    ['everything refused', { decision: 'denied' }],
    ['a part refused', { decision: 'partial' }],
    ['a vendor or purpose turned off', { tcfNarrowed: true }],
    ["the browser's opt-out signal", { source: 'gpc' }],
  ])('is a no with %s', (_, more) => expect(answer(decided(more))).toBe('refused'));

  it.each<[string, StapeDecision]>([
    ['nothing answered yet', { source: 'implied' }],
    ['nothing answered, and allowed by default', { source: 'implied', decision: 'granted' }],
    ['TCF off', { tcf: false }],
    ['a window that only informs', { model: 'optout-notice' }],
    ['no date', { timestamp: undefined }],
    ['a date to come', { timestamp: NOW + 1 }],
    ['an old date', { timestamp: NOW - STRING_LASTS_MS }],
    ['a decision not in the documents', { decision: true }],
  ])('is no answer with %s', (_, more) => expect(answer(decided(more))).toBe('none'));

  const forbids = (purpose: number, vendor: number): string => `${bin(1, 12)}${bin(purpose, 6)}00${bin(1, 12)}0${bin(vendor, 16)}`;
  it.each<[string, TcData, string]>([
    ["another platform's string", tc({}, { cmp: 507 }), 'none'],
    ['another platform in the data only', tc({ cmpId: 507 }), 'none'],
    ['another platform in the string only', tc({ cmpId: 506 }, { cmp: 507 }), 'none'],
    ['purpose 1 not asked about', tc({}, { oneLeftOut: true }), 'none'],
    ["the publisher's own texts", tc({}, { ownTexts: true }), 'none'],
    ['no list of who was shown', tc({ tcString: tc().tcString!.toString().split('.')[0] }), 'none'],
    ['a vendor who was not shown', tc({}, { seen: [7] }), 'none'],
    ['a vendor whom the publisher forbids a purpose', tc({}, { rules: forbids(2, 9) }), 'none'],
    ['a restriction for somebody else', tc({}, { rules: forbids(2, 11) }), 'granted'],
    ['a restriction on another purpose', tc({}, { rules: forbids(3, 9) }), 'granted'],
    ['a vendor refused', tc({}, { consents: [7] }), 'refused'],
    ['a vendor refused in the data only', tc({ vendor: { consents: { 7: true } } }), 'refused'],
    ['a vendor refused in the string only', tc({ vendor: { consents: { 7: true, 9: true } } }, { consents: [7] }), 'refused'],
    ['no vendor data', { ...tc(), vendor: {} }, 'refused'],
    ['a purpose refused', tc({}, { purposes: [1, 2] }), 'refused'],
    ['GDPR said not to apply', tc({ gdprApplies: false }), 'none'],
  ])('with %s', (_, data, meant) => expect(answer(undefined, data)).toBe(meant));
});

/** A window of ours that the test answers. */
function ourWindow(state: Consent = 'pending', answered = false) {
  return { signal: 'own' as const, state, answered, onChange: () => {}, start: vi.fn(function (this: ConsentPlatform) { this.onChange(); }),
    say(next: Consent, here = true) { this.state = next; this.answered = here; this.onChange(); } };
}

describe('the two windows', () => {
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  type Hear = { ready: (d: StapeDecision) => void; change: (d: StapeDecision) => void; tcf: (t: TcData | null, ok?: boolean) => void };

  /** `arrive` puts Stape's two interfaces on the page, as its scripts do some time after the snippet has run. */
  function stape(playgama = ourWindow(), options: Partial<StapePlatformOptions> = {}, page: Record<string, unknown> = {}) {
    if (!('window' in globalThis)) vi.stubGlobal('window', page);
    const on: Partial<Hear> = {};
    const snippet = vi.fn();
    const platform = new StapePlatform({ snippet, vendors: [7, 9], playgama, ...options });
    const states: Consent[] = [];
    platform.onChange = () => { if (states.at(-1) !== platform.state) states.push(platform.state); };
    const arrive = (): void => {
      Object.assign(window, {
        __stapeCmp: { on: (event: 'ready' | 'change', fn: Hear['ready']) => { on[event] = fn; } },
        __tcfapi: (command: string, version: number, fn: Hear['tcf']) => { if (command === 'addEventListener' && version === 2) on.tcf = (t, ok = true) => fn(t, ok); },
      });
      vi.advanceTimersByTime(100);
    };
    /** Up to the moment Stape's window is on screen. */
    const ask = (): void => {
      platform.start();
      playgama.say('asking');
      playgama.say('granted');
      arrive();
      on.ready!(first);
      on.tcf!(tc({ eventStatus: 'cmpuishown' }));
      vi.advanceTimersByTime(3000);
    };
    return { platform, playgama, snippet, states, on: on as Hear, arrive, ask };
  }
  const answeredNow = (more: StapeDecision = {}): StapeDecision => decided({ timestamp: Date.now(), ...more });

  it('asks about Playgama first, then lets Stape ask, and needs both', () => {
    const s = stape();
    s.platform.start();
    s.playgama.say('asking');
    expect(s.snippet).not.toHaveBeenCalled();
    s.playgama.say('granted');
    expect(s.snippet).toHaveBeenCalledTimes(1);
    s.arrive();
    s.on.ready(first);
    s.on.tcf(tc({ eventStatus: 'cmpuishown' }));
    vi.advanceTimersByTime(60 * 60 * 1000); // the player may take as long as they like
    expect(s.platform.state).toBe('asking');
    s.on.change(answeredNow());
    expect(s.platform.state).toBe('pending');
    s.on.tcf(tc());
    expect(s.states).toEqual(['pending', 'asking', 'pending', 'asking', 'pending', 'granted']);
    expect(s.platform.answered).toBe(true);
    s.playgama.say('granted');
    expect(s.snippet).toHaveBeenCalledTimes(1);
  });

  it('the consent string may come before the decision', () => {
    const s = stape();
    s.ask();
    s.on.tcf(tc());
    expect(s.platform.state).toBe('pending');
    s.on.change(answeredNow());
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', true]);
  });

  it.each<Consent>(['refused', 'none'])('loads nothing from Stape when our own window says %s', (state) => {
    const s = stape();
    s.platform.start();
    s.playgama.say('asking');
    s.playgama.say(state);
    expect(s.snippet).not.toHaveBeenCalled();
    expect([s.platform.state, s.platform.answered]).toEqual([state, true]);
  });

  it('a no to Stape counts at once, although Playgama had a yes', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow({ decision: 'denied' }));
    expect([s.platform.state, s.platform.answered]).toEqual(['refused', true]);
    s.on.change(answeredNow());
    s.on.tcf(tc());
    expect(s.platform.state, 'nothing brings it back').toBe('refused');
  });

  it('remembers both answers without asking, and says that they are not new', () => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(decided({ timestamp: NOW - 1000 }));
    s.on.tcf(tc({ eventStatus: 'tcloaded' }));
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it.each<[string, (s: ReturnType<typeof stape>) => void]>([
    ['the answer to Stape is older than its window', (s) => s.on.change(answeredNow({ timestamp: NOW - 1000 }))],
    ['only the answer about Playgama is remembered', (s) => { s.playgama.answered = false; s.on.change(answeredNow()); }],
  ])('a yes is not a new one when %s', (_, change) => {
    const s = stape();
    s.ask();
    change(s);
    s.on.tcf(tc());
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it('a yes that no window asked for here is not a new one', () => {
    const s = stape();
    s.platform.start();
    s.playgama.say('granted');
    s.arrive();
    s.on.ready(answeredNow());
    s.on.tcf(tc());
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it.each<[string, (s: ReturnType<typeof stape>) => void]>([
    ['nothing arrives', () => {}],
    ['the standard interface is missing', (s) => { s.arrive(); delete (window as never as { __tcfapi?: unknown }).__tcfapi; s.on.ready(first); }],
    ['no decision comes', (s) => { s.arrive(); s.on.tcf(tc({ eventStatus: 'cmpuishown' })); }],
    ['the string comes without the player having answered', (s) => { s.arrive(); s.on.ready(first); s.on.tcf(tc()); }],
    ['the string never follows the decision', (s) => { s.arrive(); s.on.ready(first); s.on.tcf(tc({ eventStatus: 'cmpuishown' })); s.on.change(answeredNow()); }],
  ])('gives up after a while when %s', (_, happen) => {
    const s = stape();
    s.platform.start();
    s.playgama.say('granted');
    happen(s);
    expect(s.platform.state).toBe('pending');
    vi.advanceTimersByTime(STAPE_PATIENCE_MS);
    expect(s.platform.state).toBe('none');
    s.arrive();
    s.on.change?.(answeredNow());
    s.on.tcf?.(tc());
    expect(s.platform.state, 'too late').toBe('none');
  });

  it('a snippet or an interface that breaks is no answer', () => {
    const broken = stape(ourWindow('granted'), { snippet: () => { throw new Error(); } });
    broken.platform.start();
    expect(broken.platform.state).toBe('none');
    const s = stape(ourWindow('granted'));
    s.platform.start();
    Object.assign(window, { __tcfapi: () => { throw new Error(); } });
    vi.advanceTimersByTime(100);
    expect(s.platform.state).toBe('none');
  });

  it.each<[string, (s: ReturnType<typeof stape>) => void, Consent]>([
    ['Stape hears a no', (s) => s.on.change(answeredNow({ decision: 'denied' })), 'refused'],
    ['the player turns a part off', (s) => s.on.change(answeredNow({ decision: 'partial' })), 'refused'],
    ['Stape is reset', (s) => s.on.ready(first), 'refused'],
    ['the string loses a vendor', (s) => s.on.tcf(tc({}, { consents: [9] })), 'refused'],
    ['Stape opens its window again', (s) => s.on.tcf(tc({ eventStatus: 'cmpuishown' })), 'pending'],
    ['Stape breaks', (s) => s.on.tcf(tc({ cmpStatus: 'error' })), 'none'],
    ['Stape reports a failure', (s) => s.on.tcf(null, false), 'none'],
    ['the answer about Playgama goes', (s) => s.playgama.say('none'), 'none'],
    ['the player refuses Playgama', (s) => s.playgama.say('refused'), 'refused'],
    ['either answer grows too old', () => vi.advanceTimersByTime(STRING_LASTS_MS), 'none'],
  ])('a yes ends when %s', (_, happen, state) => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    expect(s.platform.state).toBe('granted');
    happen(s);
    expect(s.platform.state).toBe(state);
  });

  it('will not start without its list of vendors, or with a consent for Playgama that is not separate', () => {
    for (const vendors of [undefined, null, [0], ['7'], [1.5]]) {
      expect(() => stape(undefined, { vendors: vendors as never }), String(vendors)).toThrow('vendors');
    }
    for (const playgama of [undefined, { ...ourWindow(), signal: 'tcf' }]) {
      expect(() => new StapePlatform({ snippet: () => {}, vendors: [], playgama: playgama as never })).toThrow('of its own');
    }
  });

  describe('on the ad host', () => {
    const source = () => ({ accepts: ['tcf'] as const, prepare: vi.fn<AdSource['prepare']>(), request: vi.fn<AdSource['request']>() });

    function serve(page = hostPage()) {
      const s = stape();
      const ads = source();
      serveFrame({ gameOrigin: 'https://game.example', eligible: () => true, platform: s.platform, source: ads });
      return { ...s, page, ads };
    }

    it('a string without the player\'s decision leads to no ad', async () => {
      const h = serve();
      h.page.hear({ type: 'prepare', yes: 'a' });
      await settle();
      h.playgama.say('granted');
      h.arrive();
      h.on.ready(first);
      h.on.tcf(tc());
      expect(h.ads.prepare).not.toHaveBeenCalled();
      expect(h.page.said.at(-1)).toMatchObject({ type: 'consent', state: 'pending' });
    });

    it('a yes from both windows, confirmed by the game, starts the ad source', async () => {
      const h = serve();
      h.page.hear({ type: 'confirm', yes: 'a' });
      await settle();
      h.playgama.say('asking');
      h.playgama.say('granted');
      h.arrive();
      h.on.ready(first);
      h.on.tcf(tc({ eventStatus: 'cmpuishown' }));
      h.on.change(answeredNow());
      h.on.tcf(tc());
      expect(h.page.said.at(-1)).toMatchObject({ type: 'consent', state: 'granted', grant: 1 });
      expect(h.ads.prepare).not.toHaveBeenCalled();

      // the next visit: both answers are remembered, for the same yes
      const page = hostPage(h.page.local);
      const again = stape(ourWindow('granted'));
      const ads = source();
      serveFrame({ gameOrigin: 'https://game.example', eligible: () => true, platform: again.platform, source: ads });
      page.hear({ type: 'prepare', yes: 'a' });
      await settle();
      again.arrive();
      again.on.ready(decided());
      again.on.tcf(tc({ eventStatus: 'tcloaded' }));
      expect(ads.prepare).not.toHaveBeenCalled();
      page.hear({ type: 'load', grant: 1 });
      expect(ads.prepare).toHaveBeenCalledTimes(1);
      again.on.change(answeredNow({ decision: 'denied' }));
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
      expect(page.local.getItem('playgama-consent-granted')).toBeNull();
    });

    it.each(STAPE_COOKIES)('is not cleared, and asks nothing, while %s comes from the parent domain', async (name) => {
      const page = hostPage(undefined, undefined, `other=1; ${name}=1`);
      const h = serve(page);
      page.hear({ type: 'confirm', yes: 'a' });
      await settle();
      expect(h.playgama.start).not.toHaveBeenCalled();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });

    it('says that forgetting failed when Stape\'s answer is still there', async () => {
      const page = hostPage(undefined, undefined, 'euconsent-v2=1');
      serve(page);
      page.hear({ type: 'forget' });
      await settle();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });
  });
});
