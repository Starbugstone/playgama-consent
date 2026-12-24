// The little of a browser that each half needs.
import { vi } from 'vitest';
import type { KeyValueStore } from '../src/preference';
import { unwrap, wrap, type FromHost, type ToHost } from '../src/protocol';

export const GAME = 'https://game.example';
export const HOST = 'https://breaks.game.example';

export function memory(): KeyValueStore & { data: Map<string, string>; clear(): void; readonly length: number } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k), clear: () => data.clear(), get length() { return data.size; } };
}

type Listener = (e: { source: unknown; origin: string; data: unknown }) => void;
type StorageListener = (e: { key: string | null; newValue: string | null }) => void;

function listeners(): { set: Set<Listener>; storage: Set<StorageListener>; addEventListener(t: string, fn: Listener): void; removeEventListener(t: string, fn: Listener): void } {
  const set = new Set<Listener>();
  const storage = new Set<StorageListener>();
  const of = (type: string): Set<unknown> => (type === 'message' ? set : storage);
  return { set, storage, addEventListener: (type, fn) => void of(type).add(fn), removeEventListener: (type, fn) => void of(type).delete(fn) };
}

export interface Frame {
  readonly said: ToHost[];
  readonly id: string;
  removed: boolean;
  /** The other half speaks; each argument can be made wrong. */
  hear(message: FromHost, wrong?: { origin?: string; source?: unknown; id?: string }): void;
}

/** The game's page. Each frame put on it is recorded, with what the game says to it. */
export function gamePage(): { frames: Frame[]; mount: (frame: HTMLIFrameElement) => void; listening: () => number; otherTab: () => void } {
  const on = listeners();
  vi.stubGlobal('window', { ...on, location: { href: `${GAME}/play`, origin: GAME, hostname: new URL(GAME).hostname } });
  vi.stubGlobal('document', { createElement: () => ({ setAttribute() {}, contentWindow: {}, remove() {} }) });
  const frames: Frame[] = [];
  return {
    frames,
    listening: () => on.set.size + on.storage.size,
    /** Another tab has stored something. */
    otherTab: () => [...on.storage].forEach((fn) => fn({ key: null, newValue: null })),
    mount: (element) => {
      const frame = element as unknown as { src: string; contentWindow: object; remove(): void };
      const id = new URL(frame.src).hash.slice(1);
      const said: ToHost[] = [];
      frame.contentWindow = {
        postMessage: (data: unknown, origin: string) => {
          if (origin !== HOST) throw new Error('said to the wrong origin');
          said.push(unwrap<ToHost>(data, id)!);
        },
      };
      const record: Frame = {
        said, id, removed: false,
        hear: (message, wrong = {}) => {
          for (const fn of [...on.set]) fn({ source: wrong.source ?? frame.contentWindow, origin: wrong.origin ?? HOST, data: wrap(wrong.id ?? id, message) });
        },
      };
      frame.remove = () => void (record.removed = true);
      frames.push(record);
    },
  };
}

/** The ad host's page inside the game's. */
/** `databases`: IndexedDB on that host, by name; `blocked` ones are open in another tab. */
export function hostPage(local = memory(), databases = new Map<string, 'free' | 'blocked'>(), jar = { text: 'left=1' }): {
  local: ReturnType<typeof memory>;
  said: FromHost[];
  cookies: string[];
  hear(message: ToHost, wrong?: { origin?: string; source?: unknown; id?: string }): void;
  /** Another tab has changed this host's storage. */
  otherTab(key?: string | null, newValue?: string | null): void;
} {
  const on = listeners();
  const said: FromHost[] = [];
  const cookies: string[] = [];
  const parent = {
    postMessage: (data: unknown, origin: string) => {
      if (origin !== GAME) throw new Error('said to the wrong origin');
      said.push(unwrap<FromHost>(data, 'job')!);
    },
  };
  const indexedDB = {
    databases: async () => [...databases.keys()].map((name) => ({ name })),
    deleteDatabase: (name: string) => {
      const removal = {} as Record<string, () => void>;
      queueMicrotask(() => {
        if (databases.get(name) === 'blocked') return removal.onblocked!();
        databases.delete(name);
        removal.onsuccess!();
      });
      return removal;
    },
  };
  vi.stubGlobal('window', { ...on, parent, location: { hash: '#job' }, localStorage: local, sessionStorage: memory(), indexedDB });
  vi.stubGlobal('document', { documentElement: {}, get cookie() { return jar.text; }, set cookie(v: string) { cookies.push(v); } });
  return {
    local, said, cookies,
    otherTab: (key = null, newValue = null) => [...on.storage].forEach((fn) => fn({ key, newValue })),
    hear: (message, wrong = {}) => {
      for (const fn of [...on.set]) fn({ source: wrong.source ?? parent, origin: wrong.origin ?? GAME, data: wrap(wrong.id ?? 'job', message) });
    },
  };
}

/** Lets every promise already settled run on. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
