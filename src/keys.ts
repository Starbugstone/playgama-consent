// What the ad host remembers of an answer, in its localStorage.

/**
 * Each names the player's yes for which the platform asked on this host, in its own window, and was told yes, or no. No
 * other grant counts: whatever a platform still remembers from before a no, and wherever it remembers it, is not an answer
 * to a new yes. A refusal is kept only so that the same question is not asked twice.
 */
export const GRANTED_KEY = 'playgama-consent-granted';
export const REFUSED_KEY = 'playgama-consent-refused';
