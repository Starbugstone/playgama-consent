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
  // disclosed vendors, allowed vendors, publisher purposes
  if (others.some((segment) => ![1, 2, 3].includes(segment.number(0, 3)) || segment.length < 20)) return null;
  const { number, length } = core!;
  if (length < FIXED_BITS || number(0, 6) !== 2) return null;
  const end = endOfCore(core!);
  if (end > length || length - end > MOST_PADDING || number(end, length - end) !== 0) return null;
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

/** Vendors with consent, vendors with legitimate interest, then the publisher's restrictions. */
function endOfCore({ number, length }: Bits): number {
  const ranges = (at: number): number => {
    let end = at + 12;
    for (let left = number(at, 12); left > 0 && end <= length; left--) end += number(end, 1) ? 33 : 17;
    return end;
  };
  let at = FIXED_BITS;
  for (let list = 0; list < 2; list++) at = number(at + 16, 1) ? ranges(at + 17) : at + 17 + number(at, 16);
  let left = number(at, 12);
  at += 12;
  for (; left > 0 && at <= length; left--) at = ranges(at + 8);
  return at;
}
