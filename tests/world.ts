// The little of a browser that each half needs.
import { vi } from 'vitest';
import type { KeyValueStore } from '../src/preference';
import { unwrap, wrap, type FromHost, type ToHost } from '../src/protocol';

export const GAME = 'https://game.example';
export const HOST = 'https://breaks.game.example';

export function memory(): KeyValueStore & { data: Map<string, string>; clear(): void } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k), clear: () => data.clear() };
}

type Listener = (e: { source: unknown; origin: string; data: unknown }) => void;

function listeners(): { set: Set<Listener>; addEventListener(t: string, fn: Listener): void; removeEventListener(t: string, fn: Listener): void } {
  const set = new Set<Listener>();
  return { set, addEventListener: (_, fn) => void set.add(fn), removeEventListener: (_, fn) => void set.delete(fn) };
}

export interface Frame {
  readonly said: ToHost[];
  readonly id: string;
  removed: boolean;
  /** The other half speaks; each argument can be made wrong. */
  hear(message: FromHost, wrong?: { origin?: string; source?: unknown; id?: string }): void;
}

/** The game's page. Each frame put on it is recorded, with what the game says to it. */
export function gamePage(): { frames: Frame[]; mount: (frame: HTMLIFrameElement) => void; listening: () => number } {
  const on = listeners();
  vi.stubGlobal('window', { ...on, location: { href: `${GAME}/play`, origin: GAME } });
  vi.stubGlobal('document', { createElement: () => ({ setAttribute() {}, contentWindow: {}, remove() {} }) });
  const frames: Frame[] = [];
  return {
    frames,
    listening: () => on.set.size,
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
export function hostPage(local = memory()): {
  local: ReturnType<typeof memory>;
  said: FromHost[];
  cookies: string[];
  hear(message: ToHost, wrong?: { origin?: string; source?: unknown; id?: string }): void;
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
  vi.stubGlobal('window', { ...on, parent, location: { hash: '#job' }, localStorage: local, sessionStorage: memory() });
  vi.stubGlobal('document', { get cookie() { return 'left=1'; }, set cookie(v: string) { cookies.push(v); } });
  return {
    local, said, cookies,
    hear: (message, wrong = {}) => {
      for (const fn of [...on.set]) fn({ source: wrong.source ?? parent, origin: wrong.origin ?? GAME, data: wrap(wrong.id ?? 'job', message) });
    },
  };
}

/** Lets every promise already settled run on. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
