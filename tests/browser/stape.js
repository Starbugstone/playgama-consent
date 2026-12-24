// Test only. The ad host as the README sets it up with Stape, but with a fake loader and a fake ad source: nobody is contacted.
import { ChoicePlatform } from '/dist/choice.js';
import { StapePlatform, serveFrame } from '/dist/host.js';
import { notice } from '/notice.js';

const DAY = 24 * 60 * 60 * 1000;
const asked = new URLSearchParams(location.search);

const platform = new StapePlatform({
  snippet: () => {
    const script = document.createElement('script');
    script.async = true;
    script.src = `/tests/browser/fake-stape.js?${asked}`;
    document.head.append(script);
  },
  vendors: [7, 9],
  playgama: new ChoicePlatform({ notice: notice('1'), language: 'en', lastsMs: { granted: 180 * DAY, refused: 180 * DAY } }),
});

const source = {
  accepts: ['tcf'],
  prepare() { console.log('stand-in source: prepare'); },
  request(on) {
    console.log('stand-in source: request');
    on.ready(() => {
      const close = document.createElement('button');
      close.textContent = 'Close';
      close.onclick = () => on.closed();
      document.body.append(close);
      on.rendered();
    });
  },
};

serveFrame({ gameOrigin: asked.get('game'), eligible: () => true, platform, source });
