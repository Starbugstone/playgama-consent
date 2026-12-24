// What the game page and the ad host say to each other.
import { VERSION } from './version';

/** `pending`: not known yet. `asking`: the platform's window is up. `none`: no valid answer, so no. */
export type Consent = 'pending' | 'asking' | 'granted' | 'refused' | 'none';

/** `yes` names the player's yes in the game. The host holds nothing over from one yes to the next. `load` answers one
 *  grant, by its number: the game's yes still stands, so the ad service may be contacted. */
export type ToHost =
  | { readonly type: 'confirm' | 'prepare'; readonly yes: string }
  | { readonly type: 'load'; readonly grant: number }
  | { readonly type: 'request' | 'show' | 'forget' };

export type FromHost =
  | { readonly type: 'consent'; readonly state: Exclude<Consent, 'granted'> }
  | { readonly type: 'consent'; readonly state: 'granted'; readonly grant: number }
  | { readonly type: 'hello' | 'ready' | 'rendered' | 'closed' | 'none' | 'forgotten' };

/** Marks this package's messages. Halves whose first two numbers differ do not hear each other, so there is no ad. */
export const CHANNEL = `playgama-consent/${VERSION.split('.', 2).join('.')}`;

/** Each frame serves one job. Its id travels in the frame's address and in every message. */
export const wrap = (id: string, message: ToHost | FromHost): object => ({ ...message, channel: CHANNEL, id });

export function unwrap<T extends ToHost | FromHost>(data: unknown, id: string): T | null {
  if (typeof data !== 'object' || data === null) return null;
  const message = data as Record<string, unknown>;
  return message.channel === CHANNEL && message.id === id && typeof message.type === 'string' ? (data as T) : null;
}
