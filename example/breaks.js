// Stand-ins on the ad host. A real page passes `TcfPlatform` and `PlaygamaSource` instead: see the README.
import { serveFrame } from '/dist/host.js';

function card(text, buttons) {
  const section = document.createElement('section');
  section.append(text);
  for (const [label, work] of buttons) {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => { section.remove(); work(); };
    section.append(button);
  }
  document.body.append(section);
}

const platform = {
  state: 'pending',
  answered: false,
  onChange() {},
  say(state) { platform.state = state; platform.onChange(); },
  start() {
    const kept = localStorage.getItem('stand-in-platform') ?? sessionStorage.getItem('stand-in-platform');
    if (kept) return platform.say(kept);
    const answer = (state) => () => { platform.answered = true; localStorage.setItem('stand-in-platform', state); platform.say(state); };
    platform.say('asking');
    card('Stand-in consent window', [['Refuse', answer('refused')], ['Accept', answer('granted')]]);
  },
};

const source = {
  prepare(wanted) { if (wanted()) document.cookie = 'stand-in-sdk=1; Path=/'; },
  request(on) {
    setTimeout(() => {
      if (!on.wanted()) return on.none();
      on.ready(() => {
        card('Stand-in ad', [['Close', () => on.closed()]]);
        on.rendered();
      });
    }, 50);
  },
};

serveFrame({ gameOrigin: new URLSearchParams(location.search).get('game'), platform, source });
