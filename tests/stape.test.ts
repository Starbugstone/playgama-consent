// Stape's side is played by objects shaped like the ones in its documentation. No real answer of a real player is in here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRANTED_KEY, serveFrame, type AdSource } from '../src/host';
import type { ConsentPlatform } from '../src/platform';
import type { Consent } from '../src/protocol';
import { STAPE_COOKIES, STAPE_ENDED_KEY, STAPE_PATIENCE_MS, StapePlatform, decisionIn, stringIn, type StapeDecision, type StapePlatformOptions } from '../src/stape';
import { STRING_LASTS_MS, type TcData } from '../src/tcf';
import { NOW, bin, core, shown, vendorBits } from './tc';
import { hostPage, memory, settle } from './world';

/** Stape's own example of a decision, for a player asked under GDPR with TCF. */
const decided = (more: StapeDecision = {}): StapeDecision & Record<string, unknown> => ({
  categories: { necessary: true, marketing: true }, source: 'user', regulation: 'gdpr', model: 'blocking-consent', tcf: true,
  postureEpoch: 1, decision: 'granted', timestamp: NOW, gpcAtDecision: false, expires_at: (NOW + 2 * STRING_LASTS_MS) / 1000, ...more,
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
  const answer = (d = decided(), t = tc(), vendors = [7, 9]): string => (decisionIn(d, NOW) === 'granted' ? stringIn(t, vendors, NOW) : decisionIn(d, NOW));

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
    ['a vendor whom the publisher forbids purpose 1', tc({}, { rules: forbids(1, 9) }), 'none'],
    ['a vendor whom the publisher forbids purpose 2', tc({}, { rules: forbids(2, 9) }), 'none'],
    ['a vendor whom the publisher forbids purpose 7', tc({}, { rules: forbids(7, 9) }), 'none'],
    ['a restriction for somebody else', tc({}, { rules: forbids(2, 11) }), 'granted'],
    ['a restriction on another purpose', tc({}, { rules: forbids(3, 9) }), 'granted'],
    ['a vendor refused', tc({}, { consents: [7] }), 'refused'],
    ['a vendor refused in the data only', tc({ vendor: { consents: { 7: true } } }), 'refused'],
    ['a vendor refused in the string only', tc({ vendor: { consents: { 7: true, 9: true } } }, { consents: [7] }), 'refused'],
    ['no vendor data', { ...tc(), vendor: {} }, 'refused'],
    ['a purpose refused', tc({}, { purposes: [1, 2] }), 'refused'],
    ['GDPR said not to apply', tc({ gdprApplies: false }), 'none'],
    ['a date rounded up to the next tenth of a second', tc({}, { updated: NOW + 100 }), 'granted'],
    ['a date to come', tc({}, { updated: NOW + 200 }), 'none'],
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
  function stape(playgama = ourWindow(), options: Partial<StapePlatformOptions> = {}, jar = { text: '' }, page: Record<string, unknown> = { localStorage: memory() }) {
    if (!('window' in globalThis)) vi.stubGlobal('window', page);
    vi.stubGlobal('document', { ...globalThis.document, get cookie() { return jar.text; }, set cookie(_: string) { throw new Error('the adapter writes no cookie'); } });
    const on: Partial<Hear> = {};
    const snippet = vi.fn();
    const platform = new StapePlatform({ snippet, vendors: [7, 9], playgama, ...options });
    const states: Consent[] = [];
    platform.onChange = () => { if (states.at(-1) !== platform.state) states.push(platform.state); };
    /** As Stape keeps its answers. */
    const keep = (name: string, value: unknown): void => {
      jar.text = [...jar.text.split('; ').filter((c) => c && !c.startsWith(`${name}=`)), `${name}=${value}`].join('; ');
    };
    const arrive = ({ stape = true, tcf = true } = {}): void => {
      if (stape) Object.assign(window, {
        __stapeCmp: { on: (event: 'ready' | 'change', fn: Hear['ready']) => { on[event] = (d) => {
          if (d.source === 'user') keep('stape_consent', encodeURIComponent(JSON.stringify(d)));
          fn(d);
        }; } },
      });
      if (tcf) Object.assign(window, {
        __tcfapi: (command: string, version: number, fn: Hear['tcf']) => { if (command === 'addEventListener' && version === 2) on.tcf = (t, ok = true) => {
          if (t?.eventStatus !== 'cmpuishown') keep('euconsent-v2', t?.tcString);
          fn(t, ok);
        }; },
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
    return { platform, playgama, snippet, states, jar, on: on as Hear, arrive, ask };
  }
  const answeredNow = (more: StapeDecision = {}): StapeDecision => decided({ timestamp: Date.now(), ...more });
  const cookie = (d: unknown): string => `stape_consent=${encodeURIComponent(JSON.stringify(d))}`;
  const theirs = `euconsent-v2=${tc().tcString}`;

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

  it.each<[string, StapeDecision, TcData]>([
    ['a decision with a date to come', { timestamp: NOW * 2 }, {}],
    ['a word for the decision that is not in the documents', { decision: 'maybe' }, {}],
    ['a failure', {}, { cmpStatus: 'error', eventStatus: undefined }],
  ])('%s is not an answer, before a yes or after it', (_, more, data) => {
    for (const before of [true, false]) {
      vi.stubGlobal('window', {});
      const s = stape();
      s.ask();
      if (!before) { s.on.change(answeredNow()); s.on.tcf(tc()); }
      const { text } = s.jar;
      if (!before) Object.defineProperty(s.jar, 'text', { get: () => text, set: () => {} });
      s.on.change(answeredNow(more));
      s.on.tcf(tc(data));
      expect(s.platform.state).toBe('none');
    }
  });

  it.each<[string, (said: StapeDecision) => string]>([
    ['another string', (said) => `euconsent-v2=another; ${cookie(said)}`],
    ['another string of the same length', (said) => `euconsent-v2=${'A'.repeat(String(tc().tcString).length)}; ${cookie(said)}`],
    ["another platform's valid string", (said) => `euconsent-v2=${tc({}, { cmp: 507 }).tcString}; ${cookie(said)}`],
    ['a string twice and no decision', () => `${theirs}; ${theirs}`],
    ['two decisions', (said) => `${theirs}; ${cookie(said)}; ${cookie(said)}`],
    ['a partial no from another tab', (said) => `${theirs}; ${cookie({ ...said, decision: 'partial' })}`],
    ['a yes from another moment', (said) => `${theirs}; ${cookie({ ...said, timestamp: Number(said.timestamp) - 1 })}`],
    ['a decision that has ended', (said) => `${theirs}; ${cookie({ ...said, expires_at: NOW / 1000 })}`],
    ['a decision without an end', (said) => `${theirs}; ${cookie({ ...said, expires_at: undefined })}`],
    ['something that cannot be read', () => `${theirs}; stape_consent=%`],
  ])('there is no yes while the cookies hold %s', (_, text) => {
    const s = stape();
    s.ask();
    const said = answeredNow();
    s.on.change(said);
    Object.defineProperty(s.jar, 'text', { get: () => text(said), set: () => {} });
    s.on.tcf(tc());
    vi.advanceTimersByTime(STAPE_PATIENCE_MS);
    expect(s.platform.state).toBe('none');
  });

  it('a string that says no before the decision does is the player\'s no too', () => {
    const s = stape();
    s.ask();
    s.on.tcf(tc({}, { consents: [7] }));
    expect([s.platform.state, s.platform.answered]).toEqual(['refused', true]);
  });

  it('waits for the rest of an answer from the moment it is given, not from when it asked', () => {
    const s = stape();
    s.ask();
    vi.advanceTimersByTime(STAPE_PATIENCE_MS * 10);
    s.on.change(answeredNow());
    vi.advanceTimersByTime(STAPE_PATIENCE_MS - 200);
    expect(s.platform.state).toBe('pending');
    s.on.tcf(tc());
    expect(s.platform.state).toBe('granted');
  });

  it('says each thing once, however long it stays so', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    const heard = vi.fn();
    s.platform.onChange = heard;
    vi.advanceTimersByTime(5000);
    expect(s.platform.state).toBe('granted');
    expect(heard).not.toHaveBeenCalled();
  });

  it('remembers both answers without asking, and says that they are not new', () => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(decided({ timestamp: NOW - 1000 }));
    s.on.tcf(tc({ eventStatus: 'tcloaded' }));
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it('a yes is not a new one when the answer about Playgama is only remembered', () => {
    const s = stape();
    s.ask();
    s.playgama.answered = false;
    s.on.change(answeredNow());
    s.on.tcf(tc());
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it.each<[string, TcData, Consent]>([
    ["another platform's string", tc({ eventStatus: 'tcloaded' }, { cmp: 507 }), 'none'],
    ['a string without a vendor', tc({ eventStatus: 'tcloaded' }, { consents: [7] }), 'refused'],
    ['a string that counts', tc({ eventStatus: 'tcloaded' }), 'granted'],
  ])("Stape's yes from an earlier visit, with %s", (_, data, state) => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(decided({ timestamp: NOW - 1000 }));
    s.on.tcf(data);
    expect(s.platform.state).toBe(state);
  });

  it('a yes is not a new one when Stape says it had it already, although its window was up', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc({ eventStatus: 'tcloaded' }));
    expect([s.platform.state, s.platform.answered]).toEqual(['granted', false]);
  });

  it('a no that the player did not give in the window is not said to be one', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow({ source: 'gpc' }));
    expect([s.platform.state, s.platform.answered]).toEqual(['refused', false]);
  });

  const ENDS: [string, number, number, number | undefined][] = [
    ['string', NOW - STRING_LASTS_MS + 5000, NOW, undefined],
    ['decision', NOW, NOW - STRING_LASTS_MS + 5000, undefined],
    ['end that Stape gives', NOW, NOW, NOW / 1000 + 5],
  ];
  /** A visit on which Stape still has an answer from an earlier one. */
  const visit = (jar: { text: string }, page: Record<string, unknown>, [, updated, timestamp, end]: (typeof ENDS)[number]) => {
    vi.unstubAllGlobals();
    const s = stape(ourWindow('granted'), {}, jar, { localStorage: page.localStorage });
    s.platform.start();
    s.arrive();
    s.on.ready({ ...decided({ timestamp }), ...(end && { expires_at: end }) });
    s.on.tcf(tc({ eventStatus: 'tcloaded' }, { updated }));
    return s;
  };

  it.each(ENDS)('a yes lasts no longer than its %s, and a clock set back does not bring it back', (...answer) => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    const s = visit(jar, page, answer);
    vi.setSystemTime(NOW + 4999);
    expect(s.platform.state).toBe('granted');
    const { text } = jar;
    vi.setSystemTime(NOW + 5000);
    expect(s.platform.state).toBe('none');
    vi.setSystemTime(NOW + 1000);
    expect(s.platform.state).toBe('none');
    expect(jar.text, "Stape's cookies are left alone").toBe(text);
    expect(visit(jar, page, answer).platform.state, 'on a later visit').toBe('pending');
    vi.advanceTimersByTime(STAPE_PATIENCE_MS);
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, ['', NOW, NOW + 1, undefined]).platform.state, 'a newer answer').toBe('granted');
  });

  it.each(ENDS)('a visit that first meets a yes past its %s ends it for later ones', (...answer) => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    vi.setSystemTime(NOW + 6000);
    expect(visit(jar, page, answer).platform.state).not.toBe('granted');
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, answer).platform.state).toBe('pending');
  });

  it('a late note about an older answer does not replace the one about a newer answer', () => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    const older = visit(jar, page, ENDS[2]!).platform;
    const answer: (typeof ENDS)[number] = ['', NOW, NOW + 1, NOW / 1000 + 5];
    vi.setSystemTime(NOW + 1);
    const newer = visit(jar, page, answer).platform;
    vi.setSystemTime(NOW + 5000);
    expect([newer.state, older.state]).toEqual(['none', 'none']);
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, answer).platform.state).toBe('pending');
  });

  describe.each<[string, () => void]>([['takes no note', () => { throw new Error('full'); }], ['drops the note without a word', () => {}]])('when the storage %s', (_, setItem) => {
    const until = (newer?: (jar: { text: string }) => void) => {
      const [jar, page] = [{ text: '' }, { localStorage: memory() }];
      page.localStorage.setItem(GRANTED_KEY, 'a');
      const s = visit(jar, page, ENDS[2]!);
      page.localStorage.setItem = setItem;
      expect([s.platform.state, page.localStorage.getItem(GRANTED_KEY)]).toEqual(['granted', 'a']);
      newer?.(jar);
      vi.setSystemTime(NOW + 5000);
      expect(s.platform.state).toBe('none');
      return page.localStorage.getItem(GRANTED_KEY);
    };

    it('the grant goes', () => expect(until()).toBeNull());
    it.each<[string, StapeDecision]>([['no', { decision: 'denied', timestamp: NOW + 1 }], ['yes', { timestamp: NOW + 1 }]])('but not when another tab has a newer %s', (_, more) => {
      expect(until((jar) => { jar.text = `${theirs}; ${cookie(decided(more))}`; })).toBe('a');
    });
  });

  it('an ended decision stays ended beside a string written anew', () => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    const s = visit(jar, page, ENDS[2]!);
    vi.setSystemTime(NOW + 5000);
    expect(s.platform.state).toBe('none');
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, ['', NOW + 1000, NOW, NOW / 1000 + 5]).platform.state).toBe('pending');
  });

  it('with a full storage, too, an ended decision takes the grant along when its string was written anew', () => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    page.localStorage.setItem(GRANTED_KEY, 'a');
    const s = visit(jar, page, ENDS[2]!);
    page.localStorage.setItem = () => { throw new Error('full'); };
    jar.text = jar.text.replace(/euconsent-v2=[^;]*/, `euconsent-v2=${tc({}, { updated: NOW + 1000 }).tcString}`);
    vi.setSystemTime(NOW + 5000);
    expect(s.platform.state).toBe('none');
    expect(page.localStorage.getItem(GRANTED_KEY)).toBeNull();
  });

  it.each<[string, (text: string) => string]>([
    ['no string', (text) => text.split('; ').find((c) => c.startsWith('stape_consent='))!],
    ['a string that was over before it', (text) => text.replace(/euconsent-v2=[^;]*/, `euconsent-v2=${tc({}, { updated: NOW - STRING_LASTS_MS }).tcString}`)],
  ])('a decision that has ended is noted beside %s', (_, change) => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    visit(jar, page, ENDS[2]!);
    vi.clearAllTimers(); // that page is closed
    jar.text = change(jar.text);
    vi.unstubAllGlobals();
    vi.setSystemTime(NOW + 5000);
    const later = stape(ourWindow('granted'), {}, jar, page);
    later.platform.start();
    later.arrive();
    vi.advanceTimersByTime(100);
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, ENDS[2]!).platform.state).toBe('pending');
  });

  it('an ended string stays ended beside a decision written anew', () => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    const s = visit(jar, page, ENDS[0]!);
    vi.setSystemTime(NOW + 5000);
    expect(s.platform.state).toBe('none');
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, ['', ENDS[0]![1], NOW + 500, undefined]).platform.state).toBe('pending');
  });

  it.each([['', false], [' and the storage is full', true]])('a new decision beside the old string is not over for that%s', (_, full) => {
    const local = memory();
    local.setItem(GRANTED_KEY, 'a');
    if (full) local.setItem = () => { throw new Error('full'); };
    const s = stape(undefined, undefined, undefined, { localStorage: local });
    s.jar.text = `euconsent-v2=${tc({}, { updated: NOW - STRING_LASTS_MS }).tcString}`;
    s.ask();
    s.jar.text = `euconsent-v2=${tc({}, { updated: NOW - STRING_LASTS_MS }).tcString}`;
    s.on.change(answeredNow());
    expect(s.platform.state).toBe('pending');
    s.on.tcf(tc());
    expect([s.platform.state, local.getItem(GRANTED_KEY)]).toEqual(['granted', 'a']);
  });

  it('a yes does not hold while the clock stands before it, nor after that', () => {
    const s = visit({ text: '' }, { localStorage: memory() }, ['', NOW, NOW, undefined]);
    expect(s.platform.state).toBe('granted');
    vi.setSystemTime(NOW - 1);
    expect(s.platform.state).toBe('none');
    vi.setSystemTime(NOW + 1);
    expect(s.platform.state).toBe('none');
  });

  it.each<[string, () => void]>([
    ['its snippet fails', () => { throw new Error('blocked'); }],
    ['its string interface fails', () => { Object.assign(window, { __tcfapi: (_: string, __: number, fn: (t: null, ok: boolean) => void) => fn(null, false) }); }],
    ['it never comes', () => {}],
  ])('a decision that has ended is noted although %s', (_, snippet) => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    visit(jar, page, ENDS[2]!);
    vi.clearAllTimers(); // that page is closed
    vi.unstubAllGlobals();
    vi.setSystemTime(NOW + 5000);
    const later = stape(ourWindow('granted'), { snippet }, jar, page);
    later.platform.start();
    vi.clearAllTimers();
    vi.setSystemTime(NOW + 1000);
    expect(visit(jar, page, ENDS[2]!).platform.state).toBe('pending');
  });

  it('a yes that another tab has seen end is over here too', () => {
    const [jar, page] = [{ text: '' }, { localStorage: memory() }];
    const s = visit(jar, page, ENDS[2]!);
    page.localStorage.setItem(`${STAPE_ENDED_KEY}${NOW}`, '1');
    expect(s.platform.state).toBe('none');
  });

  it.each([['its date', () => vi.setSystemTime(NOW + STRING_LASTS_MS)], ['its cookie', (s: ReturnType<typeof stape>) => { s.jar.text = ''; }]])('a yes that has lost %s is not renewed by what follows', (_, end) => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    end(s);
    expect(s.platform.state).toBe('none');
    s.on.tcf(tc({}, { updated: Date.now() }));
    s.on.change(answeredNow());
    expect(s.platform.state).toBe('none');
  });

  it('a yes whose cookie goes and comes back stays ended', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    const { text } = s.jar;
    s.jar.text = '';
    vi.advanceTimersByTime(100);
    s.jar.text = text;
    expect(s.platform.state).toBe('none');
  });

  it.each<[string, (s: ReturnType<typeof stape>) => void]>([
    ['its cookies go', (s) => { s.jar.text = ''; }],
    ['it grows too old', () => vi.setSystemTime(NOW + STRING_LASTS_MS)],
    ['nothing else happens', () => {}],
  ])('a yes is not picked up again after Stape has started over and %s', (_, happen) => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    s.on.tcf(tc({ eventStatus: undefined, cmpStatus: 'loading' }));
    expect(s.platform.state).toBe('none');
    happen(s);
    s.on.tcf(tc({}, { updated: Date.now() }));
    s.on.change(answeredNow());
    expect(s.platform.state).toBe('none');
  });

  it('another string that Stape reports does not carry a yes on', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    const { text } = s.jar;
    Object.defineProperty(s.jar, 'text', { get: () => text, set: () => {} });
    s.on.tcf(tc({}, { updated: NOW - 1000 }));
    expect(s.platform.state).toBe('none');
  });

  it('a no in a string from before the decision is not talked over by a later yes', () => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.tcf(tc({ eventStatus: 'tcloaded' }, { consents: [7] }));
    expect(s.platform.state).toBe('pending');
    s.on.tcf(tc({ eventStatus: 'tcloaded' }));
    s.on.ready(decided());
    expect(s.platform.state).toBe('refused');
  });

  it('a decision made at the moment the window came up is not the answer to it', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc({ eventStatus: 'cmpuishown' }));
    s.on.tcf(tc());
    vi.advanceTimersByTime(STAPE_PATIENCE_MS);
    expect(s.platform.state).toBe('none');
  });

  it('a yes that was seen without its cookie stays ended, however soon the cookie is back', () => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    const { text } = s.jar;
    s.jar.text = '';
    expect(s.platform.state).toBe('none');
    s.jar.text = text;
    expect(s.platform.state).toBe('none');
  });

  it('keeps the vendors it was started with', () => {
    const vendors = [7, 9];
    const s = stape(undefined, { vendors });
    vendors.length = 0;
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc({}, { consents: [7] }));
    expect(s.platform.state).toBe('refused');
  });

  it.each<[string, StapeDecision, TcData]>([
    ['only informs', { decision: 'granted', model: 'info-notice' }, {}],
    ['does not use TCF', { tcf: false }, {}],
    ['says that GDPR does not apply', {}, { gdprApplies: false }],
  ])('does not wait for a Stape that %s', (_, more, data) => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(decided({ source: 'implied', decision: 'denied', ...more }));
    // the first two are known before the standard interface has said a word
    if (Object.keys(data).length) s.on.tcf(tc({ eventStatus: 'cmpuishown', ...data }));
    expect(s.platform.state).toBe('none');
  });

  it('only the last time that Stape opened its window counts', () => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(first);
    s.on.tcf(tc({ eventStatus: 'cmpuishown' }));
    vi.advanceTimersByTime(1000);
    const early = answeredNow();
    vi.advanceTimersByTime(1000);
    s.on.tcf(tc({ eventStatus: 'cmpuishown' }));
    s.on.change(early);
    s.on.tcf(tc());
    expect(s.platform.state).toBe('pending');
  });

  it('a yes from before Stape opened its window is not the answer to it', () => {
    const s = stape(ourWindow('granted'));
    s.platform.start();
    s.arrive();
    s.on.ready(decided({ timestamp: NOW - 1000 }));
    s.on.tcf(tc({ eventStatus: 'cmpuishown' }));
    expect(s.platform.state).toBe('asking');
    s.on.tcf(tc());
    expect(s.platform.state).toBe('pending');
    s.on.change(answeredNow({ decision: 'partial' }));
    expect(s.platform.state).toBe('refused');
  });

  it.each<[string, (s: ReturnType<typeof stape>) => void]>([
    ['everything refused', (s) => s.on.change(answeredNow({ decision: 'denied' }))],
    ['a part refused', (s) => s.on.change(answeredNow({ decision: 'partial' }))],
    ['a vendor or purpose turned off', (s) => s.on.change(answeredNow({ tcfNarrowed: true }))],
    ['a vendor refused in the string', (s) => s.on.tcf(tc({}, { consents: [7] }))],
    ['a purpose refused in the string', (s) => s.on.tcf(tc({}, { purposes: [1, 2] }))],
  ])('a first no is final, whatever follows: %s', (_, no) => {
    const s = stape();
    s.ask();
    no(s);
    expect(s.platform.state).toBe('refused');
    s.on.change(answeredNow());
    s.on.tcf(tc());
    expect(s.platform.state).toBe('refused');
  });

  it.each([['string', cookie(decided())], ['decision', theirs]])('a yes waits for the cookie that keeps its %s', (_, before) => {
    const s = stape();
    s.ask();
    const said = answeredNow();
    s.on.change(said);
    let text = before;
    Object.defineProperty(s.jar, 'text', { get: () => text, set: () => {} });
    s.on.tcf(tc());
    expect(s.platform.state).toBe('pending');
    text = `${theirs}; ${cookie(said)}`;
    vi.advanceTimersByTime(100);
    expect(s.platform.state).toBe('granted');
  });

  it.each(['', 'euconsent-v2=another; stape_consent=1', 'stape_consent=1', `euconsent-v2=${tc().tcString}`, `${theirs}; stape_consent=partial`,
    `${theirs}; stape_consent=1; stape_consent=2`])('a yes ends without a word from Stape when another tab leaves "%s"', (text) => {
    const s = stape();
    s.ask();
    s.on.change(answeredNow());
    s.on.tcf(tc());
    expect(s.platform.state).toBe('granted');
    s.jar.text = text;
    expect(s.platform.state).toBe('none');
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
    ['the standard interface is missing', (s) => { s.arrive({ tcf: false }); s.on.ready(first); }],
    ["Stape's own interface is missing", (s) => { s.arrive({ stape: false }); s.on.tcf(tc()); }],
    ['no decision comes', (s) => { s.arrive(); s.on.tcf(tc({ eventStatus: 'cmpuishown' })); }],
    ['the string comes without the player having answered', (s) => { s.arrive(); s.on.ready(first); s.on.tcf(tc()); }],
    ['the cookie is never written', (s) => { s.arrive(); s.on.ready(decided({ timestamp: NOW })); Object.defineProperty(s.jar, 'text', { get: () => '', set: () => {} }); s.on.tcf(tc()); }],
    ['the string never follows the decision', (s) => { s.arrive(); s.on.ready(first); s.on.tcf(tc({ eventStatus: 'cmpuishown' })); vi.advanceTimersByTime(1); s.on.change(answeredNow()); }],
  ])('gives up after a while when %s', (_, happen) => {
    const s = stape();
    s.platform.start();
    s.playgama.say('granted');
    happen(s);
    expect(s.platform.state).toBe('pending');
    vi.advanceTimersByTime(STAPE_PATIENCE_MS + 100);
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
    ['Stape opens its window again', (s) => s.on.tcf(tc({ eventStatus: 'cmpuishown' })), 'refused'],
    ['Stape breaks', (s) => s.on.tcf(tc({ cmpStatus: 'error', eventStatus: undefined })), 'none'],
    ['Stape reports a failure', (s) => s.on.tcf(null, false), 'none'],
    ['Stape reports a failure with the old data', (s) => s.on.tcf(tc(), false), 'none'],
    ["the browser's opt-out signal is heard", (s) => s.on.change(answeredNow({ source: 'gpc' })), 'refused'],
    ['the answer about Playgama goes', (s) => s.playgama.say('none'), 'none'],
    ['the player refuses Playgama', (s) => s.playgama.say('refused'), 'refused'],
    ['either answer grows too old', () => vi.setSystemTime(Date.now() + STRING_LASTS_MS), 'none'],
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

    function serve(jar = { text: '' }, databases?: Map<string, 'free' | 'blocked'>) {
      const page = hostPage(undefined, databases, jar);
      const s = stape(undefined, undefined, jar);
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
      vi.advanceTimersByTime(1);
      h.on.change(answeredNow());
      h.on.tcf(tc());
      expect(h.page.said.at(-1)).toMatchObject({ type: 'consent', state: 'granted', grant: 1 });
      expect(h.ads.prepare).not.toHaveBeenCalled();

      // the next visit: both answers are remembered, for the same yes
      const page = hostPage(h.page.local, undefined, h.jar);
      const again = stape(ourWindow('granted'), undefined, h.jar);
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
      const h = serve({ text: `other=1; ${name}=1` });
      const { page } = h;
      page.hear({ type: 'confirm', yes: 'a' });
      await settle();
      expect(h.playgama.start).not.toHaveBeenCalled();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });

    it('says so too when another tab writes it back while the rest is being cleared', async () => {
      const databases = new Map<string, 'free' | 'blocked'>([['ads', 'free']]);
      const jar = { text: '' };
      const { page } = serve(jar, databases);
      page.hear({ type: 'forget' });
      jar.text = 'stape_consent=1';
      await settle();
      expect(databases.size).toBe(0);
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });

    it('says so too when another tab answers about Playgama meanwhile', async () => {
      const { page } = serve(undefined, new Map<string, 'free' | 'blocked'>([['ads', 'free']]));
      page.hear({ type: 'forget' });
      page.local.setItem('playgama-consent-choice', 'from another tab');
      await settle();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });

    it('says so too when another tab makes a database meanwhile', async () => {
      const databases = new Map<string, 'free' | 'blocked'>([['ads', 'free']]);
      const { page } = serve(undefined, databases);
      page.hear({ type: 'forget' });
      databases.set('new', 'free');
      await settle();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });

    it('says that forgetting failed when Stape\'s answer is still there', async () => {
      const { page } = serve({ text: 'euconsent-v2=1' });
      page.hear({ type: 'forget' });
      await settle();
      expect(page.said.at(-1)).toMatchObject({ type: 'none' });
    });
  });
});
