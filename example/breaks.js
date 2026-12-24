// Stand-ins on the ad host. A real page passes a real source, and a platform that this source accepts: see the README.
// `?own` uses our own consent window instead of the stand-in platform.
import { ChoicePlatform } from '/dist/choice.js';
import { serveFrame } from '/dist/host.js';
import { notice } from './notice.js';

const DAY = 24 * 60 * 60 * 1000;
const asked = new URLSearchParams(location.search);

function card(text, buttons) {
  const section = document.createElement('section');
  section.className = 'card';
  section.append(text);
  for (const [label, work] of buttons) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => { section.remove(); work(); };
    section.append(button);
  }
  document.body.append(section);
}

const standIn = {
  signal: 'own',
  state: 'pending',
  answered: false,
  onChange() {},
  say(state) { standIn.state = state; standIn.onChange(); },
  start() {
    const kept = localStorage.getItem('stand-in-platform') ?? sessionStorage.getItem('stand-in-platform');
    if (kept) return standIn.say(kept);
    const answer = (state) => () => { standIn.answered = true; localStorage.setItem('stand-in-platform', state); standIn.say(state); };
    standIn.say('asking');
    card('Stand-in consent window', [['Refuse', answer('refused')], ['Accept', answer('granted')]]);
  },
};

const platform = asked.has('own')
  ? new ChoicePlatform({ notice: notice(asked.get('notice') ?? '1'), language: asked.get('language') ?? 'en', lastsMs: { granted: 180 * DAY, refused: 180 * DAY } })
  : standIn;

const source = {
  accepts: ['own'],
  prepare(wanted) { console.log('stand-in source: prepare'); if (wanted()) document.cookie = 'stand-in-sdk=1; Path=/'; },
  request(on) {
    console.log('stand-in source: request');
    setTimeout(() => {
      if (!on.wanted()) return on.none();
      on.ready(() => {
        card('Stand-in ad', [['Close', () => on.closed()]]);
        on.rendered();
      });
    }, 50);
  },
};

// A real rule is the publisher's approved policy. `?who=no` and `?who=unknown` try the other answers.
const eligible = () => (asked.has('who') ? { no: false }[asked.get('who')] ?? null : true);

serveFrame({ gameOrigin: asked.get('game'), eligible, platform, source });
