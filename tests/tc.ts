// Consent strings made up for these tests. They never leave them: nobody's consent is in one.
export const NOW = Date.UTC(2026, 11, 24);

/** A complete core string for these tests only, naming no vendor unless `tail` does. `tail`: the bits after the fixed part. */
export function core({ version = 2, updated = NOW, cmp = 0, specific = true, purposes = [1, 2, 7], oneLeftOut = false, ownTexts = false, tail = '0'.repeat(17 + 17 + 12) } = {}): string {
  const bits = [...Array<number>(213).fill(0), ...tail].map(Number);
  while (bits.length % 6) bits.push(0);
  const put = (from: number, length: number, n: number): void => {
    for (let i = 0; i < length; i++) bits[from + i] = Math.floor(n / 2 ** (length - 1 - i)) % 2;
  };
  put(0, 6, version);
  put(42, 36, updated / 100);
  put(78, 12, cmp);
  put(138, 1, Number(specific));
  put(139, 1, Number(ownTexts));
  put(200, 1, Number(oneLeftOut));
  for (const p of purposes) put(151 + p, 1, 1);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return Array.from({ length: bits.length / 6 }, (_, i) => alphabet[parseInt(bits.slice(i * 6, i * 6 + 6).join(''), 2)]).join('');
}

export const bin = (n: number, length: number): string => n.toString(2).padStart(length, '0');

/** A list of vendors as a string holds it, one bit each. */
export const vendorBits = (...ids: number[]): string => {
  const highest = Math.max(0, ...ids);
  return `${bin(highest, 16)}0${Array.from({ length: highest }, (_, i) => Number(ids.includes(i + 1))).join('')}`;
};

/** The segment that says which vendors the player was shown. */
export function shown(...ids: number[]): string {
  const bits = `001${vendorBits(...ids)}`;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return (bits.padEnd(Math.ceil(bits.length / 6) * 6, '0').match(/.{6}/g) ?? []).map((six) => alphabet[parseInt(six, 2)]).join('');
}
