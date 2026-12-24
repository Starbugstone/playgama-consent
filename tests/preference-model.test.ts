// The promises of the stored choice, over many random sequences: tabs with two notices that open and close, storage that
// fails in one way at a time, an ad host that can be out of reach, and time that passes.
import { expect, it } from 'vitest';
import { StoredPreference } from '../src/preference';
import { FakeStorage } from './fake-storage';

const LASTS = 1000;

/** The same numbers every time. */
function dice(seed: number): (sides: number) => number {
  let n = seed + 1;
  return (sides) => {
    n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    n ^= n >>> 13;
    return (n >>> 0) % sides;
  };
}

function play(seed: number): void {
  const roll = dice(seed);
  const s = new FakeStorage();
  let now = 1e6;
  /** What the ad host holds, by the id it was given. */
  let host: string | null = null;
  /** The last word of the player, in whichever tab. */
  let word: 'nothing' | 'yes' | 'no' = 'nothing';
  let everYes = false;
  let trouble = false;
  const steps: string[] = [];
  const open = () => ({ p: new StoredPreference({ storage: s, key: 'k', notice: 1 + roll(2), lastsMs: { granted: LASTS, denied: LASTS }, now: () => now }), refused: new Set<string>() });
  const tabs = [open(), open(), open()];
  const check = (ok: boolean, promise: string): void => {
    if (!ok) throw new Error(`${promise}\nseed ${seed}: ${steps.join(', ')}`);
  };

  for (let i = 0; i < 25; i++) {
    const n = roll(tabs.length);
    const tab = tabs[n]!;
    const act = roll(9);
    if (act <= 1) {
      const kept = tab.p.choose('granted');
      steps.push(`${n} yes${kept ? '' : ' (not kept)'}`);
      word = kept ? 'yes' : 'no';
      everYes ||= kept;
      check((tab.p.yes() !== null) === kept, 'a yes counts exactly when it was kept');
    } else if (act <= 3) {
      const id = tab.p.yes();
      if (id) tab.refused.add(id);
      tab.p.choose('denied');
      steps.push(`${n} no`);
      const first = word === 'yes';
      word = 'no';
      check(tab.p.yes() === null, 'a no counts at once');
      // a storage that drops things can lose the note for tabs that never knew; the one that said the first no does know
      if (first || !trouble) check(host === null || tab.p.leftovers, 'a no asks for a clearing when the ad host holds something');
    } else if (act === 4) {
      const id = tab.p.yes();
      if (id) host = id; // the consent window, or an ad
      steps.push(`${n} uses ${id ? 'its yes' : 'nothing'}`);
    } else if (act === 5) {
      if (tab.p.leftovers) {
        check(everYes, 'nobody is contacted without a yes');
        const reached = roll(3) > 0;
        steps.push(`${n} ${reached ? 'clears' : 'fails to clear'}`);
        if (reached) {
          host = null;
          tab.p.cleared();
          check(!tab.p.leftovers, 'one clearing is enough');
        }
      }
    } else if (act === 6) {
      s.fault = ([null, null, 'full', 'dropping', 'stuck'] as const)[roll(5)]!;
      trouble ||= s.fault !== null;
      steps.push(`storage ${s.fault ?? 'works'}`);
    } else if (act === 7) {
      now += roll(4) === 0 ? LASTS : 1;
      steps.push('time');
    } else {
      tabs[n] = open();
      steps.push(`${n} opens again`);
    }
    for (const { p, refused } of tabs) {
      const id = p.yes();
      check(id === null || word === 'yes', 'no tab has a yes after a no in any tab');
      check(id === null || !refused.has(id), 'a refused yes does not come back');
    }
  }
}

it('keeps its promises over 20,000 random sequences', () => {
  expect(() => { for (let seed = 0; seed < 20_000; seed++) play(seed); }).not.toThrow();
}, 30_000);
