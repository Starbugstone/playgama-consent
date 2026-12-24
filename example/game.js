import { BreakFrame, StoredPreference } from '/dist/index.js';

const DAY = 24 * 60 * 60 * 1000;
const log = (text) => { document.querySelector('#log').textContent = text; };
const on = (id, work) => document.querySelector(id).addEventListener('click', () => { log(''); void work(); });

// While the frame is up, nothing behind it takes a press or a key. Afterwards the focus goes back to where it was.
const main = document.querySelector('main');
let before = null;
new MutationObserver(() => {
  const frame = document.querySelector('.outside:not(.forget)');
  if (Boolean(frame) === main.inert) return;
  if (frame) before = document.activeElement;
  main.inert = Boolean(frame);
  (frame ?? before)?.focus();
}).observe(document.body, { childList: true });

const preference = new StoredPreference({
  storage: localStorage, key: 'example-choice', notice: 1, lastsMs: { granted: 180 * DAY, denied: 180 * DAY },
});
const breaks = new BreakFrame({
  url: new URLSearchParams(location.search).get('host'), // a constant in a real game
  yes: preference.yes,
  patienceMs: 4000,
  mount: (frame, purpose) => {
    frame.className = `outside ${purpose}`;
    frame.title = purpose === 'consent' ? 'Consent' : 'Advertisement';
    document.body.append(frame);
  },
});

async function no() {
  preference.choose('denied');
  if (preference.leftovers && await breaks.forget()) preference.cleared();
  log('no ads');
}

on('#yes', async () => {
  preference.choose('granted');
  const consent = await breaks.confirm();
  if (consent === 'refused') await no();
  else log(`consent: ${consent}`);
});
on('#no', no);
on('#break', async () => {
  const over = new AbortController(); // abort it when the player moves on
  const ad = await breaks.request({ signal: over.signal });
  await ad?.show();
  if (breaks.consent === 'refused') return no(); // the platform has heard a no, now or in the meantime
  log(ad ? 'back in the game' : `no ad (${breaks.consent})`);
});

// for scripts/browser.mjs
Object.assign(window, { breaks, preference });
