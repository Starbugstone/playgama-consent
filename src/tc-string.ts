// The few fields of an IAB TC string (version 2) that say whether it can be relied on. The whole core segment is walked, so
// a string cut short or made up is not taken for one. Layout:
// https://github.com/InteractiveAdvertisingBureau/GDPR-Transparency-and-Consent-Framework/blob/master/TCFv2/IAB%20Tech%20Lab%20-%20Consent%20string%20and%20vendor%20list%20formats%20v2.md

export interface TcCore {
  readonly updated: number;
  readonly serviceSpecific: boolean;
  readonly purposes: ReadonlySet<number>;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Version, dates, CMP and list details, purposes and publisher country. The vendors follow. */
const FIXED_BITS = 213;
/** Encoders fill up to whole characters, bytes, or both. */
const MOST_PADDING = 23;

/** Null for anything that is not a complete version 2 string. */
export function readTcString(value: unknown): TcCore | null {
  if (typeof value !== 'string' || !/^[\w-]+(\.[\w-]+)*$/.test(value)) return null;
  const [core, ...others] = value.split('.').map(reader);
  const kinds = others.map((segment) => segment.number(0, 3));
  if (new Set(kinds).size < kinds.length || !others.every((segment, i) => fits(segment, endOfOther(segment, kinds[i]!)))) return null;
  const { number, length } = core!;
  if (length < FIXED_BITS || number(0, 6) !== 2) return null;
  if (!fits(core!, endOfCore(core!))) return null;
  const purposes = new Set<number>();
  for (let p = 1; p <= 24; p++) if (number(151 + p, 1)) purposes.add(p);
  return { updated: number(42, 36) * 100, serviceSpecific: number(138, 1) === 1, purposes };
}

interface Bits {
  readonly length: number;
  readonly number: (from: number, count: number) => number;
}

function reader(segment: string): Bits {
  const bit = (i: number): number => (ALPHABET.indexOf(segment[Math.floor(i / 6)] ?? 'A') >> (5 - (i % 6))) & 1;
  return {
    length: segment.length * 6,
    number: (from, count) => {
      let n = 0;
      for (let i = from; i < from + count; i++) n = n * 2 + bit(i);
      return n;
    },
  };
}

/** The segment ends where its fields do, but for padding. */
const fits = ({ number, length }: Bits, end: number): boolean => end <= length && length - end <= MOST_PADDING && number(end, length - end) === 0;

/** Disclosed vendors, allowed vendors, or the publisher's own purposes. */
function endOfOther(segment: Bits, kind: number): number {
  if (kind === 1 || kind === 2) return endOfVendors(segment, 3);
  return kind === 3 ? 57 + 2 * segment.number(51, 6) : Infinity;
}

/** Infinity when a range is not one: vendor numbers start at 1, go up, and stay within the list's highest. */
function endOfRanges({ number, length }: Bits, at: number, highest = 0xffff): number {
  let end = at + 12;
  let last = 0;
  for (let left = number(at, 12); left > 0 && end <= length; left--) {
    const range = number(end, 1) === 1;
    const from = number(end + 1, 16);
    const to = range ? number(end + 17, 16) : from;
    if (from <= last || to < from || to > highest) return Infinity;
    last = to;
    end += range ? 33 : 17;
  }
  return end;
}

/** A list of vendors, by range or one bit each. */
function endOfVendors(segment: Bits, at: number): number {
  const highest = segment.number(at, 16);
  return segment.number(at + 16, 1) ? endOfRanges(segment, at + 17, highest) : at + 17 + highest;
}

/** Vendors with consent, vendors with legitimate interest, then the publisher's restrictions. */
function endOfCore(core: Bits): number {
  let at = endOfVendors(core, endOfVendors(core, FIXED_BITS));
  let left = core.number(at, 12);
  at += 12;
  for (; left > 0 && at <= core.length; left--) at = endOfRanges(core, at + 8);
  return at;
}
