import { describe, expect, it } from 'vitest';
import { StoredPreference, type KeyValueStore } from '../src/preference';
import { FakeStorage } from './fake-storage';
import { memory } from './world';

const DAY = 24 * 60 * 60 * 1000;
const make = (storage: KeyValueStore | null, more: { notice?: number; now?: () => number } = {}) =>
  new StoredPreference({ storage, key: 'k', notice: 1, lastsMs: { granted: 180 * DAY, denied: Infinity }, ...more });

describe('the preference', () => {
  it('is nothing until the player answers', () => {
    expect(make(memory()).answer).toBeNull();
    expect(make(memory()).yes()).toBeNull();
    expect(make(null).yes()).toBeNull();
  });

  it('each answer lasts as long as the game says', () => {
    let now = 1e12;
    const p = make(memory(), { now: () => now });
    expect(p.choose('granted')).toBe(true);
    now += 180 * DAY - 1;
    expect(p.yes()).not.toBeNull();
    now += 1;
    expect(p.answer).toBeNull();
    p.choose('denied');
    now += 5000 * DAY;
    expect(p.answer?.choice).toBe('denied');
  });

  it('an answer from the future or for an older notice does not count', () => {
    const s = memory();
    make(s, { now: () => 2e12 }).choose('granted');
    expect(make(s, { now: () => 1e12 }).answer).toBeNull();
    expect(make(s, { now: () => 2e12, notice: 2 }).answer).toBeNull();
    expect(make(s, { now: () => 2e12 }).yes()).not.toBeNull();
  });

  it.each(['', 'null', '1', '"granted"', '{', '[]', '{"choice":"yes","at":1,"id":"a","notice":1}', '{"choice":"granted","at":"1","id":"a","notice":1}',
    '{"choice":"granted","at":1,"notice":1}', '{"choice":"granted","at":1,"id":"","notice":1}'])('damaged storage is no answer: %s', (text) => {
    const s = memory();
    s.setItem('k', text);
    expect(make(s, { now: () => 2 }).answer).toBeNull();
  });

  it('another tab counts at once, and its later yes is a different yes', () => {
    const s = memory();
    const [a, b] = [make(s), make(s)];
    a.choose('granted');
    const first = a.yes();
    b.choose('denied');
    expect(a.yes()).toBeNull();
    b.choose('granted');
    expect(a.yes()).not.toBeNull();
    expect(a.yes()).not.toBe(first);
  });

  it('a refusal that cannot be stored still counts, and the older yes does not come back', () => {
    const s = memory();
    const p = make(s);
    p.choose('granted');
    s.setItem = () => { throw new Error('full'); };
    expect(p.choose('denied')).toBe(false);
    expect(p.answer?.choice).toBe('denied');
    expect(make(s).yes()).toBeNull();
  });

  it('a yes that cannot be stored gives way to a no stored later in another tab', () => {
    const s = memory();
    const full = make({ ...s, setItem: () => { throw new Error('full'); } });
    expect(full.choose('granted')).toBe(false);
    expect(full.yes()).not.toBeNull();
    make(s).choose('denied');
    expect(full.answer?.choice).toBe('denied');
    s.data.clear(); // another tab's next no could not be stored either
    expect(full.yes()).toBeNull();
  });

  it('blocked storage never throws', () => {
    const blocked = () => { throw new Error('blocked'); };
    const p = make({ getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(p.answer).toBeNull();
    expect(p.choose('granted')).toBe(false);
    expect(p.yes()).not.toBeNull();
  });

  it('knows when the ad host still has something to clear', () => {
    const s = memory();
    const p = make(s);
    p.choose('denied');
    expect(p.leftovers).toBe(false); // it was never contacted
    p.choose('granted');
    expect(p.leftovers).toBe(false); // in use
    p.choose('denied');
    p.choose('denied');
    expect(make(s).leftovers).toBe(true);
    expect(make(s, { notice: 2 }).leftovers).toBe(true);
    p.cleared();
    expect(p.leftovers).toBe(false);
    expect(p.answer?.choice).toBe('denied');
    p.choose('granted');
    p.cleared(); // too late: another yes is in force
    p.choose('denied');
    expect(p.leftovers).toBe(true);
  });
});

// The cases Tumbleworks found around v0.1.0 (its tests/breaks/choice.test.ts), asked of the package itself.
describe('storage that fails', () => {
  const agreed = () => {
    const s = new FakeStorage();
    const p = make(s);
    p.choose('granted');
    return { s, p, before: p.yes() };
  };

  it.each(['full', 'dropping', 'blocked'] as const)('says so when an answer is not kept: %s', (fault) => {
    for (const choice of ['granted', 'denied'] as const) {
      const s = new FakeStorage();
      s.fault = fault;
      expect(make(s).choose(choice)).toBe(false);
      s.fault = null;
      expect(make(s).answer).toBeNull();
    }
  });

  it.each(['full', 'dropping'] as const)('a refusal that is not kept ends the older yes, here, in other tabs and on later visits: %s', (fault) => {
    const { s, p } = agreed();
    const other = make(s);
    s.fault = fault;
    expect(p.choose('denied')).toBe(false);
    expect(p.answer?.choice).toBe('denied');
    expect(p.leftovers, 'the ad host still has to be cleared').toBe(true);
    expect(other.yes()).toBeNull();
    s.fault = null;
    expect(make(s).yes()).toBeNull();
    expect(p.yes(), 'nor does it come back when the browser recovers').toBeNull();
  });

  it('a browser that neither writes nor removes still hears the refusal on this page', () => {
    const { s, p } = agreed();
    s.setItem = s.removeItem = () => {};
    expect(p.choose('denied')).toBe(false);
    expect([p.yes(), p.leftovers]).toEqual([null, true]);
  });

  it('a yes that is not kept is never taken for the one before it', () => {
    const { s, p, before } = agreed();
    s.fault = 'dropping';
    expect(p.choose('granted')).toBe(false);
    expect(p.yes()).not.toBe(before);
    expect(make(s).yes()).toBeNull();
  });

  it.each(['full', 'dropping'] as const)('a refusal already kept survives when the note that the host is clear is not: %s', (fault) => {
    const { s, p } = agreed();
    p.choose('denied');
    s.fault = fault;
    p.cleared();
    expect(p.leftovers).toBe(false);
    s.fault = null;
    expect(make(s).answer?.choice).toBe('denied');
    expect(make(s).leftovers, 'cleared once more, to be sure').toBe(true);
  });

  it('a page that knew of a yes still has the ad host cleared when storage can no longer be read', () => {
    const { s, p } = agreed();
    const reader = make(s); // another page that has only seen it
    reader.yes();
    s.fault = 'blocked';
    for (const page of [p, reader]) {
      page.choose('denied');
      expect([page.yes(), page.leftovers]).toEqual([null, true]);
      page.cleared();
      expect(page.leftovers).toBe(false);
    }
    const stranger = make(s); // never knew of one: the ad host is not contacted for it
    stranger.choose('denied');
    expect(stranger.leftovers).toBe(false);
  });

  it('a new yes on the same page never takes the id of the one refused before, however stuck the storage', () => {
    for (const blockedMeanwhile of [false, true]) {
      let now = 1e12;
      const s = new FakeStorage();
      const p = make(s, { now: () => now });
      p.choose('granted');
      const before = p.yes();
      now += 1000;
      const { getItem } = s;
      s.setItem = s.removeItem = () => { throw new Error('read-only'); };
      if (blockedMeanwhile) s.getItem = () => { throw new Error('blocked'); };
      p.choose('denied');
      s.getItem = getItem;
      now += 1000;
      expect(p.choose('granted')).toBe(false);
      expect(p.yes()).not.toBeNull();
      expect(p.yes()).not.toBe(before);
    }
  });

  describe('tabs with an older and a newer notice', () => {
    /** The newer one has cleared the ad host, as the yes means nothing to it. */
    const cleared = (fault: FakeStorage['fault'] = null) => {
      const { s } = agreed();
      const newer = make(s, { notice: 2 });
      expect(newer.leftovers).toBe(true);
      s.fault = fault;
      newer.cleared();
      expect(newer.leftovers).toBe(false);
      s.fault = null;
      return { s, newer, older: make(s) };
    };

    it('a yes whose traces were cleared is over for the older one too', () => {
      const { s, older } = cleared();
      expect(older.yes()).toBeNull();
      expect(older.leftovers).toBe(false);
      expect(s.items.size).toBe(0);
    });

    it.each([[null, 'older'], ['dropping', 'older'], [null, 'newer'], ['dropping', 'newer']] as const)('a new yes is cleared after a no: storage %s, in the %s one', (fault, where) => {
      const tabs = cleared();
      tabs.older.choose('granted');
      tabs.s.fault = fault;
      tabs[where].choose('denied');
      expect(tabs[where].leftovers).toBe(true);
      tabs.s.fault = null;
      expect(make(tabs.s).yes()).toBeNull();
    });

    it.each(['older', 'newer'] as const)('and so is an old one that the storage would not let go of, in the %s one', (where) => {
      const tabs = cleared('stuck');
      expect(tabs.older.yes()).not.toBeNull();
      tabs[where].choose('denied');
      expect(tabs[where].leftovers).toBe(true);
    });
  });

  it('a no clears after any yes on record, whatever 0.1.0 noted beside it, and although this page had said no before', () => {
    for (const saidNo of [false, true]) {
      const { s } = agreed();
      const p = make(s);
      if (saidNo) {
        s.fault = 'full';
        p.choose('denied');
        p.cleared();
        s.fault = null;
      }
      s.setItem('k', JSON.stringify({ choice: 'granted', at: 1, id: 'old', notice: 1, leftovers: false }));
      p.choose('denied');
      expect(p.leftovers).toBe(true);
    }
  });

  it('a no without any yes before it has nothing to clear', () => {
    const s = new FakeStorage();
    for (let i = 0; i < 3; i++) make(s).choose('denied');
    expect(make(s).leftovers).toBe(false);
  });

  it('a page-only yes gives way to a newer answer of another tab', () => {
    let now = 1e12;
    const s = new FakeStorage();
    const p = make(s, { now: () => now });
    s.fault = 'dropping';
    p.choose('granted');
    const own = p.yes();
    s.fault = null;
    now += 1;
    const other = make(s, { now: () => now });
    other.choose('granted');
    expect(own).not.toBeNull();
    expect(p.yes()).toBe(other.yes());
    other.choose('denied');
    expect(p.yes()).toBeNull();
    expect(p.leftovers).toBe(true);
  });

  it.each(['full', 'dropping'] as const)('a second refusal that is not kept leaves the first one in place: %s', (fault) => {
    const { s, p } = agreed();
    p.choose('denied');
    s.fault = fault;
    expect(p.choose('denied')).toBe(false);
    s.fault = null;
    expect(make(s).answer?.choice).toBe('denied');
  });
});
