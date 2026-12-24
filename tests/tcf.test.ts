import { afterEach, describe, expect, it, vi } from 'vitest';
import { readTcString } from '../src/tc-string';
import { STRING_LASTS_MS, TcfPlatform, answerIn, type TcData, type TcfApi } from '../src/tcf';
import { NOW, bin, core, shown } from './tc';
import { settle } from './world';

/** The example in the IAB's own description of the format. */
const IAB_EXAMPLE = 'CQSbk4AQSbk4ANwAAAENAwCgAAAAAAAAAAYgACPAAAAA.IDKQA4AAgAKAGQAygAAA.YAAAAAAAAAAA';

const said = (more: TcData = {}, string: Parameters<typeof core>[0] = {}): TcData => ({
  tcString: core(string), gdprApplies: true, isServiceSpecific: true, cmpStatus: 'loaded', eventStatus: 'tcloaded',
  purpose: { consents: Object.fromEntries((string.purposes ?? [1, 2, 7]).map((p) => [p, true])) }, ...more,
});

describe('the TC string', () => {
  it("reads the IAB's own example", () => {
    const string = readTcString(IAB_EXAMPLE)!;
    expect(new Date(string.updated).getUTCFullYear()).toBeGreaterThanOrEqual(2025);
    expect(string.purposes).toBeInstanceOf(Set);
  });

  it('reads the fields it needs', () => {
    expect(readTcString(core({ purposes: [1, 24], cmp: 506 }))).toMatchObject({ updated: NOW, cmpId: 506, serviceSpecific: true, purposes: new Set([1, 24]), purposeOneLeftOut: false, standardTexts: true });
    expect(readTcString(core({ oneLeftOut: true }))!.purposeOneLeftOut).toBe(true);
    expect(readTcString(core({ ownTexts: true }))!.standardTexts).toBe(false);
  });

  const range = `${bin(900, 16)}1${bin(2, 12)}0${bin(7, 16)}1${bin(800, 16)}${bin(900, 16)}`;
  const none = '0'.repeat(17);

  it.each([
    ['vendors by bit', `${bin(10, 16)}0${'1'.repeat(10)}${none}${bin(0, 12)}`],
    ['vendors by range', `${range}${range}${bin(0, 12)}`],
    ["publisher's restrictions", `${none}${none}${bin(1, 12)}${bin(3, 6)}01${bin(1, 12)}1${bin(7, 16)}${bin(9, 16)}`],
  ])('walks a string with %s, and refuses it cut short or drawn out', (_, tail) => {
    expect(readTcString(core({ tail }))).not.toBeNull();
    expect(readTcString(core({ tail: tail.slice(0, -7) }))).toBeNull();
    expect(readTcString(core({ tail: `${tail}${'0'.repeat(30)}` }))).toBeNull();
    expect(readTcString(core({ tail: `${tail}000001` }))).toBeNull();
  });

  it('knows which vendors have consent, however they are written', () => {
    const having = (tail: string) => [0, 1, 6, 7, 8, 799, 800, 850, 900, 901, 1.5].filter((id) => readTcString(core({ tail }))!.vendor(id));
    expect(having(`${range}${none}${bin(0, 12)}`)).toEqual([7, 800, 850, 900]);
    expect(having(`${bin(8, 16)}000000010${none}${bin(0, 12)}`)).toEqual([7]);
    expect(having(`${none}${range}${bin(0, 12)}`), 'a legitimate interest is no consent').toEqual([]);
  });

  it('knows which vendors the player was shown, if the string says so', () => {
    expect(readTcString(core())!.disclosed).toBeNull();
    const { disclosed } = readTcString(`${core()}.${shown(3, 10)}`)!;
    expect([2, 3, 4, 10, 11].filter((id) => disclosed!(id))).toEqual([3, 10]);
  });

  it('knows what the publisher forbids to a vendor', () => {
    const rule = (purpose: number, type: number, from: number, to: number) => `${bin(purpose, 6)}${bin(type, 2)}${bin(1, 12)}1${bin(from, 16)}${bin(to, 16)}`;
    const { forbidden } = readTcString(core({ tail: `${range}${none}${bin(4, 12)}${rule(2, 1, 1, 50)}${rule(1, 2, 8, 8)}${rule(7, 0, 5, 9)}${rule(7, 0, 20, 20)}` }))!;
    expect([4, 5, 9, 10, 20].filter((id) => forbidden(7, id))).toEqual([5, 9, 20]);
    expect(forbidden(2, 7), 'asking for consent forbids nothing').toBe(false);
    expect([7, 8].map((id) => forbidden(1, id)), 'a legitimate interest instead of consent').toEqual([false, true]);
  });

  it.each([
    ['downwards', 1, 9, 2], ['beyond the highest', 1, 850, 901], ['from nobody', 1, 0, 3],
  ])('refuses a vendor range that goes %s', (_, count, from, to) => {
    const tail = `${bin(900, 16)}1${bin(count, 12)}1${bin(from, 16)}${bin(to, 16)}${none}${bin(0, 12)}`;
    expect(readTcString(core({ tail }))).toBeNull();
    expect(readTcString(`${core()}.IAFQAYAEgAEA`)).toBeNull();
  });

  it("reads the other segments in full, each kind once", () => {
    const [, vendors, publisher] = IAB_EXAMPLE.split('.');
    for (const good of [vendors, publisher, `${vendors}.${publisher}`]) expect(readTcString(`${core()}.${good}`), good).not.toBeNull();
    for (const bad of ['A', 'IA', 'YAAA', 'I__w', `${vendors}.${vendors}`, `${publisher}.${publisher}`, vendors!.slice(0, -5), `${publisher}AAAA`, 'gAAAAAAAAAAA']) {
      expect(readTcString(`${core()}.${bad}`), bad).toBeNull();
    }
  });

  it.each([undefined, null, 7, {}, '', 'preview', core().slice(0, 20), `${core()} `, `${core()}.`, core({ tail: '' }), core({ version: 1 }), core({ version: 3 })])('nothing else is one: %s', (value) => {
    expect(readTcString(value)).toBeNull();
  });
});

describe('what the platform says', () => {
  it('counts when every part agrees', () => {
    expect(answerIn(said(), NOW)).toBe('granted');
  });

  it.each([1, 2, 7])('without purpose %i it is a refusal, whichever part says so', (missing) => {
    const purposes = [1, 2, 7].filter((p) => p !== missing);
    expect(answerIn(said({}, { purposes }), NOW)).toBe('refused');
    expect(answerIn(said({ purpose: { consents: { 1: true, 2: true, 7: true } } }, { purposes }), NOW)).toBe('refused');
    expect(answerIn(said({ purpose: { consents: Object.fromEntries(purposes.map((p) => [p, true])) } }), NOW)).toBe('refused');
  });

  it.each<[string, TcData]>([
    ['no string', said({ tcString: undefined })],
    ['a made-up string', said({ tcString: 'yes' })],
    ['GDPR said not to apply', said({ gdprApplies: false })],
    ['GDPR not known yet', said({ gdprApplies: undefined })],
    ['consent given for other sites', said({ isServiceSpecific: false })],
    ['a string for other sites', said({}, { specific: false })],
    ['a broken platform', said({ cmpStatus: 'error' })],
    ['a string too old', said({}, { updated: NOW - STRING_LASTS_MS })],
    ['a string from the future', said({}, { updated: NOW + 60 * 60 * 1000 })],
  ])('is no answer with %s', (_, data) => {
    expect(answerIn(data, NOW)).toBe('none');
  });

  it('a string may be rounded up to the next tenth of a second, and no further', () => {
    expect(answerIn(said({}, { updated: NOW + 100 }), NOW + 1)).toBe('granted');
    expect(answerIn(said({}, { updated: NOW + 100 }), NOW)).toBe('none');
  });

  it('truthy is not true', () => {
    expect(answerIn(said({ purpose: { consents: { 1: 1, 2: 'yes', 7: true } } }), NOW)).toBe('refused');
  });
});

describe('the platform', () => {
  afterEach(() => vi.unstubAllGlobals());

  function start(playgama: (api: TcfApi) => Promise<boolean | null> = async () => true, api?: unknown, now = () => NOW) {
    const page: { __tcfapi?: unknown } = {};
    vi.stubGlobal('window', page);
    let hear: (data: TcData | null, success: boolean) => void = () => {};
    const states: string[] = [];
    const platform = new TcfPlatform({
      snippet: () => { page.__tcfapi = api ?? ((command: string, _: number, fn: typeof hear) => { if (command === 'addEventListener') hear = fn; }); },
      playgama, now,
    });
    platform.onChange = () => states.push(platform.state);
    platform.start();
    return { platform, states, hear: (data: TcData | null, success = true) => hear(data, success) };
  }

  it('grants only once Playgama itself has a yes', async () => {
    const p = start();
    p.hear(said());
    expect(p.platform.state).toBe('pending');
    await settle();
    expect(p.platform.state).toBe('granted');
  });

  it.each<[string, () => Promise<boolean | null>, string]>([
    ['no', async () => false, 'refused'],
    ['unknown', async () => null, 'none'],
    ['truthy', async () => 'yes' as unknown as boolean, 'none'],
    ['broken', async () => { throw new Error(); }, 'none'],
    ['silent', () => new Promise(() => {}), 'pending'],
  ])('the answer for Playgama is %s', async (_, playgama, state) => {
    const p = start(playgama);
    p.hear(said());
    await settle();
    expect(p.platform.state).toBe(state);
  });

  it('a slow yes for Playgama never outlives a newer refusal', async () => {
    let answer: (yes: boolean) => void = () => {};
    const p = start(() => new Promise((r) => { answer = r; }));
    p.hear(said());
    p.hear(said({ eventStatus: 'useractioncomplete' }, { purposes: [1] }));
    answer(true);
    await settle();
    expect(p.platform.state).toBe('refused');
  });

  it('waits while it loads, asks, then answers', async () => {
    const p = start();
    p.hear({ cmpStatus: 'stub' });
    p.hear(said({ eventStatus: 'cmpuishown' }));
    p.hear(said({ eventStatus: 'useractioncomplete' }));
    await settle();
    expect(p.states).toEqual(['pending', 'asking', 'pending', 'granted']);
    expect(p.platform.answered).toBe(true);
    p.hear(said());
    await settle();
    expect([p.platform.state, p.platform.answered]).toEqual(['granted', false]); // remembered, not given now
  });

  it('a yes ends when the platform reports a problem', async () => {
    for (const [data, success] of [[null, true], [said(), false], [said({ eventStatus: undefined }), true], [said({ cmpStatus: 'error' }), true]] as const) {
      const p = start();
      p.hear(said());
      await settle();
      expect(p.platform.state).toBe('granted');
      p.hear(data, success);
      await settle();
      expect(p.platform.state).toBe('none');
    }
  });

  it('a yes ends when its string grows too old', async () => {
    let now = NOW;
    const p = start(undefined, undefined, () => now);
    p.hear(said());
    await settle();
    now += STRING_LASTS_MS - 1;
    expect(p.platform.state).toBe('granted');
    now += 1;
    expect(p.platform.state).toBe('none');
  });

  it('a missing or broken platform is no answer', () => {
    expect(start(undefined, 'no function').platform.state).toBe('none');
    expect(start(undefined, () => { throw new Error(); }).platform.state).toBe('none');
  });
});
