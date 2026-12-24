import type { KeyValueStore } from '../src/preference';

/** From Tumbleworks (tests/breaks). `localStorage` as browsers break it: full, silently dropping writes, blocked, or unable to remove. */
export class FakeStorage implements KeyValueStore {
  readonly items = new Map<string, string>();
  fault: 'full' | 'dropping' | 'blocked' | 'stuck' | null = null;
  /** The fault touches only this key. */
  only: string | null = null;

  private broken(key: string, ...faults: string[]): boolean {
    return this.fault !== null && faults.includes(this.fault) && (this.only === null || this.only === key);
  }

  getItem(key: string): string | null {
    if (this.broken(key, 'blocked')) throw new Error('SecurityError');
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.broken(key, 'full', 'blocked')) throw new Error('QuotaExceededError');
    if (!this.broken(key, 'dropping')) this.items.set(key, value);
  }

  removeItem(key: string): void {
    if (this.broken(key, 'blocked')) throw new Error('SecurityError');
    if (!this.broken(key, 'stuck')) this.items.delete(key);
  }

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    for (const key of [...this.items.keys()]) this.removeItem(key);
  }
}
