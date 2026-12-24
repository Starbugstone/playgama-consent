// The window itself. Refusing takes one press, like accepting, and looks the same. Nothing is ticked beforehand, and the
// focus starts on the title, not on an answer.
import type { Notice, Party } from './notice';

/** A second tap meant for the game's own question must not answer this one. */
export const SETTLE_MS = 500;

/** Low specificity, so the host page's own style sheet wins. */
const STYLE = `
:where(.consent-choice) { position: fixed; inset: 0; display: flex; flex-direction: column; background: #fff; color: #1b1b1f; font: 16px/1.45 system-ui, sans-serif; }
:where(.consent-choice) :where(.text) { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 20px; }
:where(.consent-choice) :where(h1) { margin: 0 0 8px; font-size: 22px; line-height: 1.2; outline: none; }
:where(.consent-choice) :where(h2) { margin: 16px 0 4px; font-size: 16px; }
:where(.consent-choice) :where(p, ul) { margin: 0 0 10px; }
:where(.consent-choice) :where(ul) { padding-left: 20px; }
:where(.consent-choice) :where(a) { color: #0b4fb3; }
:where(.consent-choice) :where(input) { width: 22px; height: 22px; margin: 0 8px 0 0; vertical-align: -5px; }
:where(.consent-choice) :where(.answers) { display: flex; flex-wrap: wrap; gap: 10px; padding: 12px 20px; border-top: 1px solid #c9c9d2; }
:where(.consent-choice) :where(button) { flex: 1 1 130px; min-height: 48px; padding: 8px 12px; border: 2px solid #1b1b1f; border-radius: 8px; background: #fff; color: #1b1b1f; font: 700 16px system-ui, sans-serif; cursor: pointer; }
:where(.consent-choice) :where(button, a, input):focus-visible { outline: 3px solid #0b4fb3; outline-offset: 2px; }
@media (max-height: 760px), (max-width: 374px) {
  :where(.consent-choice) { font-size: 15px; line-height: 1.35; }
  :where(.consent-choice) :where(.text) { padding: 10px 14px; }
  :where(.consent-choice) :where(h1) { margin-bottom: 4px; font-size: 18px; }
  :where(.consent-choice) :where(p, ul) { margin-bottom: 5px; }
  :where(.consent-choice) :where(.answers) { gap: 8px; padding: 8px 14px; }
  :where(.consent-choice) :where(button) { flex-basis: 0; padding: 4px 6px; font-size: 14px; }
}
@media (max-height: 560px) {
  :where(.consent-choice) { font-size: 14px; }
  :where(.consent-choice) :where(button) { min-height: 44px; }
}`;

/** The ids of the purposes accepted: none after a refusal. */
export function askInWindow(notice: Notice, language: string): Promise<readonly string[]> {
  const text = notice.texts[language]!;
  const ticks = new Map<string, HTMLInputElement>();
  const title = make('h1', text.title);
  title.tabIndex = -1;
  const purposes = make('ul');
  for (const id of notice.purposes) {
    const { name, detail } = text.purposes[id]!;
    const tick = make('input');
    tick.type = 'checkbox';
    tick.hidden = tick.disabled = true; // disabled too: a press on the label would tick it unseen
    ticks.set(id, tick);
    const label = make('label');
    label.append(tick, make('strong', name));
    const item = make('li');
    item.append(label, make('p', detail));
    purposes.append(item);
  }
  const companies = make('ul');
  for (const party of notice.recipients) {
    const item = link(party);
    item.append(`: ${party.purposes.map((id) => text.purposes[id]!.name).join(', ')}`);
    companies.append(item);
  }
  const publisher = make('ul');
  publisher.append(link(notice.publisher));

  const who = make('h2', text.recipients);
  who.id = 'consent-recipients';
  const jump = make('a', `${text.recipients} (${notice.recipients.length})`);
  jump.href = '#consent-recipients';
  jump.addEventListener('click', (e) => {
    e.preventDefault(); // the address holds the frame's job
    who.scrollIntoView();
  });
  const list = make('p');
  list.append(jump);

  const reading = make('div');
  reading.className = 'text';
  reading.append(
    title, make('p', text.intro), list, purposes, make('p', text.needed), make('p', text.refusing), make('p', text.withdrawing),
    who, companies, make('p', text.data), make('p', text.rights), publisher,
  );
  const answers = make('div');
  answers.className = 'answers';
  const dialog = make('section');
  dialog.className = 'consent-choice';
  dialog.lang = language;
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-label', text.title);
  dialog.append(reading, answers);

  return new Promise((resolve) => {
    const shown = performance.now();
    const button = (label: string, press: () => void): HTMLButtonElement => {
      const element = make('button', label);
      element.type = 'button';
      element.addEventListener('click', () => {
        if (performance.now() - shown >= SETTLE_MS) press();
      });
      answers.append(element);
      return element;
    };
    const answer = (accepted: readonly string[]): void => {
      dialog.remove();
      resolve(accepted);
    };
    button(text.refuse, () => answer([]));
    button(text.accept, () => answer(notice.purposes));
    const choose = button(text.choose, () => {
      ticks.forEach((tick) => (tick.hidden = tick.disabled = false));
      choose.remove();
      button(text.save, () => answer(notice.purposes.filter((id) => ticks.get(id)!.checked)));
      const [first] = ticks.values();
      first!.scrollIntoView({ block: 'center' });
      first!.focus();
    });
    const sheet = new CSSStyleSheet(); // unlike a style element, a strict Content-Security-Policy allows it
    sheet.replaceSync(STYLE);
    document.adoptedStyleSheets.push(sheet);
    document.body.append(dialog);
    title.focus({ preventScroll: true });
  });
}

function link({ name, policy }: Party): HTMLLIElement {
  const a = make('a', name);
  a.href = policy;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  const item = make('li');
  item.append(a);
  return item;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
