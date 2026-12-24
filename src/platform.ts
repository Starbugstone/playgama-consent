import type { Consent } from './protocol';

/** How an answer can be passed on. `tcf`: the CMP API of a platform registered with IAB Europe, which others can read for
 *  themselves. `own`: this package's own window, which nobody else reads. The two are never passed off as each other. */
export type Signal = 'tcf' | 'own';

export interface ConsentPlatform {
  readonly signal: Signal;
  readonly state: Consent;
  /** The state is what the player has just answered in the platform's own window, on this page; not one it remembers. */
  readonly answered: boolean;
  /** Cookies it may leave on this host. If one is still there after the host was cleared, it belongs to a parent domain, and
   *  the host counts as not cleared. */
  readonly cookies?: readonly string[];
  /** Called on every change, at any time. */
  onChange: () => void;
  /** Called once per page, after the player has said yes in the game. It asks the player if it holds no valid answer. */
  start(): void;
}
