// The few fields of an IAB TC string (core segment, version 2) that say whether it can be relied on. Layout:
// https://github.com/InteractiveAdvertisingBureau/GDPR-Transparency-and-Consent-Framework/blob/master/TCFv2/IAB%20Tech%20Lab%20-%20Consent%20string%20and%20vendor%20list%20formats%20v2.md

export interface TcCore {
  readonly updated: number;
  readonly serviceSpecific: boolean;
  readonly purposes: ReadonlySet<number>;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Version, dates, CMP and list details, purposes and publisher country: the part every core segment has. */
const FIXED_BITS = 213;

/** Null for anything that is not a version 2 string. */
export function readTcString(value: unknown): TcCore | null {
  if (typeof value !== 'string' || !/^[\w-]+(\.[\w-]+)*$/.test(value)) return null;
  const core = value.split('.')[0]!;
  if (core.length * 6 < FIXED_BITS) return null;
  const bit = (i: number): number => (ALPHABET.indexOf(core[Math.floor(i / 6)]!) >> (5 - (i % 6))) & 1;
  const number = (from: number, length: number): number => {
    let n = 0;
    for (let i = from; i < from + length; i++) n = n * 2 + bit(i);
    return n;
  };
  if (number(0, 6) !== 2) return null;
  const purposes = new Set<number>();
  for (let p = 1; p <= 24; p++) if (bit(151 + p)) purposes.add(p);
  return { updated: number(42, 36) * 100, serviceSpecific: bit(138) === 1, purposes };
}
