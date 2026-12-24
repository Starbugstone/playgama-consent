// What the player is told before they choose. The publisher writes it; this file only refuses one with a gap in it. It
// names no ad service, and whether the text is true and complete is for the publisher to check.

export interface Party {
  readonly name: string;
  /** The address of its privacy policy, https only. */
  readonly policy: string;
}

export interface Recipient extends Party {
  /** Ids from `Notice.purposes`. */
  readonly purposes: readonly string[];
}

export interface NoticeText {
  readonly title: string;
  /** Who asks, and for what. */
  readonly intro: string;
  /** By purpose id. */
  readonly purposes: Readonly<Record<string, { readonly name: string; readonly detail: string }>>;
  /** What an ad needs: leaving one purpose out means no ad. */
  readonly needed: string;
  /** What changes, and what does not, after a no. */
  readonly refusing: string;
  /** How to change the answer later. */
  readonly withdrawing: string;
  /** Which data, for how long, and to which countries. */
  readonly data: string;
  /** The player's rights, and where to use them. */
  readonly rights: string;
  /** The heading of the list of everyone who reads or stores data. */
  readonly recipients: string;
  readonly refuse: string;
  readonly accept: string;
  /** Opens the choice by purpose, then `save` confirms it. */
  readonly choose: string;
  readonly save: string;
}

export interface Notice {
  /** The publisher's name for this text, for people to read. The digest is what decides whether an answer still counts. */
  readonly version: string;
  readonly publisher: Party;
  /** Every company that reads or stores data on the device, or decides what happens to it. */
  readonly recipients: readonly Recipient[];
  /** Ids. An ad needs a yes to all of them. */
  readonly purposes: readonly string[];
  /** By language code, such as `en`. */
  readonly texts: Readonly<Record<string, NoticeText>>;
}

const LINES = ['title', 'intro', 'needed', 'refusing', 'withdrawing', 'data', 'rights', 'recipients', 'refuse', 'accept', 'choose', 'save'] as const;

/** What is missing. Empty when nothing is. */
export function gapsIn(notice: Notice): string[] {
  const gaps: string[] = [];
  const need = (ok: boolean, gap: string): void => void (ok || gaps.push(gap));
  const party = (p: Party | undefined, who: string): void => {
    need(says(p?.name), `${who}: name`);
    need(isHttps(p?.policy), `${who}: policy (https)`);
  };
  const purposes = notice.purposes ?? [];
  const recipients = notice.recipients ?? [];
  const texts = Object.entries(notice.texts ?? {});
  need(says(notice.version), 'version');
  party(notice.publisher, 'publisher');
  need(recipients.length > 0, 'recipients');
  recipients.forEach((r, i) => {
    party(r, `recipient ${i + 1}`);
    need(r.purposes?.length > 0 && r.purposes.every((id) => purposes.includes(id)), `recipient ${i + 1}: purposes`);
  });
  need(purposes.length > 0 && purposes.every(says) && new Set(purposes).size === purposes.length, 'purposes');
  for (const id of purposes) need(recipients.some((r) => r.purposes?.includes(id)), `purpose ${id}: nobody has it`);
  need(texts.length > 0, 'texts');
  for (const [language, text] of texts) {
    for (const line of LINES) need(says(text[line]), `${language}: ${line}`);
    for (const id of purposes) {
      const purpose = text.purposes && Object.hasOwn(text.purposes, id) ? text.purposes[id] : undefined;
      need(says(purpose?.name) && says(purpose?.detail), `${language}: purpose ${id}`);
    }
  }
  return gaps;
}

/** SHA-256 of the whole notice, in every language, whatever the order of its keys. Publish it with the text, somewhere that
 *  keeps the date, to show later what a record refers to. */
export async function noticeDigest(notice: Notice): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(sorted(notice))));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  // pairs, not an object: an object would put number-like keys first and lose a key such as `__proto__`
  return Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]);
}

const says = (text: unknown): boolean => typeof text === 'string' && text.trim() !== '';

function isHttps(address: unknown): boolean {
  try {
    return typeof address === 'string' && new URL(address).protocol === 'https:';
  } catch {
    return false;
  }
}
