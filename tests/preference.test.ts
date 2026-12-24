import { describe, expect, it } from 'vitest';
import { StoredPreference, type KeyValueStore } from '../src/preference';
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
