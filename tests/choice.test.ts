import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHOICE_KEY, ChoicePlatform, type ChoiceRecord } from '../src/choice';
import { askInWindow } from '../src/choice-window';
import { gapsIn, noticeDigest, type Notice } from '../src/notice';
import { VERSION } from '../src/version';
import { memory } from './world';

vi.mock('../src/choice-window', () => ({ askInWindow: vi.fn() }));
const asked = vi.mocked(askInWindow);

const text = (language: string) => ({
  ...Object.fromEntries(['title', 'intro', 'needed', 'refusing', 'withdrawing', 'data', 'rights', 'recipients', 'refuse', 'accept', 'choose', 'save'].map((line) => [line, `${language} ${line}`])),
  purposes: { store: { name: 'Store', detail: 'On this device' }, count: { name: 'Count', detail: 'The ads shown' } },
}) as unknown as Notice['texts'][string];
const NOTICE: Notice = {
  version: '1', publisher: { name: 'Us', policy: 'https://us.example/privacy' },
  recipients: [{ name: 'Ads', policy: 'https://ads.example/privacy', purposes: ['store', 'count'] }],
  purposes: ['store', 'count'], texts: { en: text('en'), fr: text('fr') },
};
const LASTS = { granted: 100, refused: 50 };

let local = memory();
let now = 1000;
beforeEach(() => {
  now = 1000;
  local = memory();
  vi.stubGlobal('window', { localStorage: local });
  asked.mockReset().mockResolvedValue(['store', 'count']);
});
afterEach(() => vi.unstubAllGlobals());

/** One page of the ad host, as far as it gets. */
async function open(change: Partial<Notice> = {}, language = 'en') {
  const platform = new ChoicePlatform({ notice: { ...NOTICE, ...change }, language, lastsMs: LASTS, now: () => now });
  const states: string[] = [];
  platform.onChange = () => void states.push(platform.state);
  platform.start();
  await vi.waitFor(() => expect(['granted', 'refused', 'none']).toContain(platform.state));
  return { platform, states };
}
const kept = (): ChoiceRecord => JSON.parse(local.getItem(CHOICE_KEY)!);
const keep = (change: object): void => local.setItem(CHOICE_KEY, JSON.stringify({ ...kept(), ...change }));

describe('our own consent window', () => {
  it('starts nothing by itself', () => {
    const platform = new ChoicePlatform({ notice: NOTICE, language: 'en', lastsMs: LASTS });
    expect([platform.state, platform.record, platform.signal]).toEqual(['pending', null, 'own']);
    expect(asked).not.toHaveBeenCalled();
  });

  it('a yes to everything is a yes, with a record of what was read and when', async () => {
    const { platform, states } = await open({}, 'fr');
    expect(states).toEqual(['asking', 'granted']);
    expect(platform.answered).toBe(true);
    expect(kept()).toEqual({
      choice: 'granted', accepted: ['store', 'count'], at: 1000, until: 1100, version: '1', digest: await noticeDigest(NOTICE), language: 'fr', release: VERSION,
    });
    expect(platform.record).toEqual(kept());
  });

  it.each([[[]], [['store']], [['count']], [['store', 'other']]])('anything less is a no: %o', async (accepted) => {
    asked.mockResolvedValue(accepted);
    const { platform } = await open();
    expect(platform.state).toBe('refused');
    expect(kept()).toMatchObject({ choice: 'refused', accepted: accepted.filter((id) => id !== 'other') });
  });

  it('remembers either answer, and does not call it a new one', async () => {
    for (const [accepted, state] of [[['store', 'count'], 'granted'], [[], 'refused']] as const) {
      local.clear();
      asked.mockReset().mockResolvedValue(accepted);
      await open();
      const later = await open();
      expect(later.states).toEqual([state]);
      expect(later.platform.answered).toBe(false);
      expect(asked).toHaveBeenCalledOnce();
    }
  });

  it('asks again when an answer is too old, each kind by its own limit', async () => {
    for (const [accepted, limit] of [[['store', 'count'], 100], [[], 50]] as const) {
      local.clear();
      now = 1000;
      asked.mockReset().mockResolvedValue(accepted);
      await open();
      now = 1000 + limit - 1;
      await open();
      expect(asked).toHaveBeenCalledTimes(1);
      now = 1000 + limit;
      await open();
      expect(asked).toHaveBeenCalledTimes(2);
    }
  });

  it('a yes that ends while the page is open stops counting there and then', async () => {
    const { platform } = await open();
    now += 100;
    expect([platform.state, platform.record]).toEqual(['none', null]);
    expect(local.data.size, 'gone, so that no longer limit revives it').toBe(0);
    now -= 100; // nor a clock set back
    expect(platform.state).toBe('none');
  });

  it('an old answer that ends leaves a newer one alone', async () => {
    const { platform } = await open();
    now += 50;
    await open({ version: '2' });
    const newer = kept();
    now += 60;
    expect(platform.state).toBe('none');
    expect(kept()).toEqual(newer);
  });

  it('an old answer does not come back when answers later last longer', async () => {
    await open();
    now = 1100;
    const platform = new ChoicePlatform({ notice: NOTICE, language: 'en', lastsMs: { granted: 1e6, refused: 1e6 }, now: () => now });
    platform.start();
    await vi.waitFor(() => expect(platform.state).toBe('granted'));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('an answer that a shorter limit or another notice has ended stays ended when that is undone', async () => {
    for (const change of ['limit', 'notice']) {
      local.clear();
      now = 1000;
      asked.mockReset().mockResolvedValueOnce(['store', 'count']).mockReturnValue(new Promise(() => {})); // nobody answers any more
      await open();
      now = 1010;
      const during = new ChoicePlatform({
        notice: change === 'notice' ? { ...NOTICE, version: '2' } : NOTICE, language: 'en', now: () => now,
        lastsMs: change === 'limit' ? { granted: 5, refused: 5 } : LASTS,
      });
      during.start();
      await vi.waitFor(() => expect(during.state).toBe('asking'));
      const after = new ChoicePlatform({ notice: NOTICE, language: 'en', lastsMs: LASTS, now: () => now });
      after.start();
      await vi.waitFor(() => expect(after.state).toBe('asking'));
    }
  });

  it.each([['cleared', []], ['answered with a no', []], ['answered with another yes', ['store', 'count']]])('a yes %s in another tab no longer stands here', async (what, accepted) => {
    const { platform } = await open();
    if (what === 'cleared') local.clear();
    else {
      asked.mockResolvedValue(accepted);
      await open({ version: '2' });
    }
    expect([platform.state, platform.record]).toEqual(['none', null]);
  });

  it('shows, and records, the notice as it was given, whatever happens to that object later', async () => {
    const mine = structuredClone(NOTICE) as { texts: { en: { intro: string } } } & Notice;
    const platform = new ChoicePlatform({ notice: mine, language: 'en', lastsMs: LASTS, now: () => now });
    platform.start();
    mine.texts.en.intro = 'Something else';
    await vi.waitFor(() => expect(platform.state).toBe('granted'));
    expect(await noticeDigest(asked.mock.calls[0]![0])).toBe(kept().digest);
  });

  it('asks again when a word of the notice changes, in any language, whatever its version says', async () => {
    await open();
    await open({ version: '2' });
    await open({ recipients: [...NOTICE.recipients, { name: 'More', policy: 'https://more.example/', purposes: ['count'] }] });
    await open({ texts: { ...NOTICE.texts, fr: { ...NOTICE.texts.fr!, data: 'Autre chose' } } });
    expect(asked).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['from the future', { at: 2000 }], ['without a time', { at: null }], ['with a yes nobody gave', { accepted: ['store'] }],
    ['with a no that is a yes', { choice: 'refused' }], ['with an unknown answer', { choice: 'maybe' }], ['without its purposes', { accepted: 'store,count' }],
    ['of another text', { digest: 'x' }], ['of another version', { version: '2' }], ['without a version', { version: undefined }],
    ['in an unknown language', { language: 'de' }], ['without a release', { release: undefined }], ['with a strange time', { at: [1000] }],
    ['without an end', { until: undefined }], ['with a purpose twice', { accepted: ['store', 'count', 'count'] }],
    ['with a purpose nobody asked about', { accepted: ['store', 'count', 'other'] }], ['with a word too many', { extra: 1 }],
  ])('a record %s is not one', async (_, change) => {
    await open();
    keep(change);
    await open();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it.each(['{', 'null', '1', '[]', '"granted"'])('nor is %s', async (junk) => {
    local.setItem(CHOICE_KEY, junk);
    await open();
    expect(asked).toHaveBeenCalledOnce();
  });

  it.each([['full', () => { throw new Error(); }], ['forgetful', () => {}]])('without a record there is no yes: storage is %s', async (_, setItem) => {
    local.setItem = setItem;
    const { platform, states } = await open();
    expect(states).toEqual(['asking', 'none']);
    expect(platform.record).toBeNull();
    asked.mockResolvedValue([]);
    expect((await open()).platform.state).toBe('refused');
  });

  it('a window that cannot be drawn is no answer', async () => {
    asked.mockRejectedValue(new Error());
    expect((await open()).states).toEqual(['asking', 'none']);
    expect(local.data.size).toBe(0);
  });

  it('refuses a language it has no text for, and an answer without an end', () => {
    const make = (change: object) => () => new ChoicePlatform({ notice: NOTICE, language: 'en', lastsMs: LASTS, ...change });
    expect(make({ language: 'de' })).toThrow('de');
    expect(make({ language: 'toString' })).toThrow('toString');
    for (const granted of [Infinity, NaN, 0, -1, 1.5]) expect(make({ lastsMs: { granted, refused: 1 } })).toThrow('end');
    expect(make({ notice: { ...NOTICE, recipients: [] } })).toThrow('recipients');
  });
});

describe('the notice', () => {
  const [ads] = NOTICE.recipients;
  it('is whole', () => expect(gapsIn(NOTICE)).toEqual([]));

  it.each<[string, object]>([
    ['version', { version: ' ' }],
    ['publisher: name', { publisher: { name: '', policy: 'https://us.example/' } }],
    ['publisher: policy (https)', { publisher: { name: 'Us', policy: 'http://us.example/' } }],
    ['publisher: policy (https)', { publisher: { name: 'Us', policy: 'javascript:alert(1)' } }],
    ['recipient 1: policy (https)', { recipients: [{ ...ads, policy: 'soon' }] }],
    ['recipient 1: purposes', { recipients: [ads, ads].map((r, i) => (i ? r : { ...r, purposes: ['store', 'other'] })) }],
    ['purpose count: nobody has it', { recipients: [{ ...ads, purposes: ['store'] }] }],
    ['purposes', { purposes: ['store', 'count', 'count'] }],
    ['texts', { texts: {} }],
    ['fr: refusing', { texts: { en: text('en'), fr: { ...text('fr'), refusing: '' } } }],
    ['fr: purpose count', { texts: { en: text('en'), fr: { ...text('fr'), purposes: { store: { name: 'S', detail: 'D' } } } } }],
  ])('has a gap: %s', (gap, change) => expect(gapsIn({ ...NOTICE, ...change } as Notice)).toContain(gap));

  it('nothing at all is all gaps, not a crash', () => expect(gapsIn({} as Notice)).toContain('publisher: name'));

  it('has one digest whatever the order of its keys, and another for any change', async () => {
    const digest = await noticeDigest(NOTICE);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await noticeDigest(Object.fromEntries(Object.entries(NOTICE).reverse()) as unknown as Notice)).toBe(digest);
    expect(await noticeDigest({ ...NOTICE, purposes: ['count', 'store'] })).not.toBe(digest);
  });
});
