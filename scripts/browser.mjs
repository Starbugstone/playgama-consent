// Both halves in a real browser, on two origins, with the stand-ins of example/. Needs `npm run build` first, and Chrome
// (or a Playwright browser: set BROWSER_CHANNEL to an empty string).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const serve = async (headers) => {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const body = await readFile(root + (/^\/(dist|tests\/browser)\//.test(path) ? path : `/example${path}`));
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/plain', ...headers() }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return server;
};

let game = '';
let near = '';
const { version } = JSON.parse(await readFile(`${root}package.json`, 'utf8'));
const servers = [await serve(() => ({})), await serve(() => ({})), await serve(() => ({ 'content-security-policy': `frame-ancestors ${game} ${near}; style-src 'self'; script-src 'self'` }))];
game = `http://127.0.0.1:${servers[0].address().port}`;
// another site as well as another port, so cookies are apart too
const stranger = `http://127.0.0.1:${servers[1].address().port}`;
const host = `http://localhost:${servers[2].address().port}`;

// two names on one site, as a game and its ad host have them: Stape's cookies are for the same site only
near = `http://game.localhost:${servers[0].address().port}`;
const nearHost = `http://breaks.game.localhost:${servers[2].address().port}`;

const channel = process.env.BROWSER_CHANNEL ?? 'chrome';
const browser = await chromium.launch(channel ? { channel } : {});
try {
  const context = await browser.newContext({ viewport: { width: 375, height: 690 } });
  context.setDefaultTimeout(8000);
  const outside = [];
  const guard = (route) => {
    const { origin } = new URL(route.request().url());
    if ([game, host, stranger, near, nearHost].includes(origin)) return route.continue();
    outside.push(route.request().url());
    return route.abort();
  };
  await context.route('**/*', guard);
  const hostRequests = [];
  context.on('request', (r) => { if (r.url().startsWith(host)) hostRequests.push(r.url()); });

  const address = `${game}/game.html?host=${encodeURIComponent(`${host}/breaks.html?game=${encodeURIComponent(game)}`)}`;
  const page = await context.newPage();
  await page.goto(address);
  const frame = page.frameLocator('iframe');
  const press = (id) => page.locator(id).click();
  const log = (text) => page.locator('#log', { hasText: text }).waitFor();
  const frames = () => page.locator('iframe').count();
  await page.evaluate(() => localStorage.setItem('save', 'level 9'));
  /** Presses "Close" on the stand-in ad. A browser may drop a press on a frame that has only just appeared: then it is pressed
   *  again, and said so. A press that arrives and does not close the ad is a fault. */
  const closeAd = async (p) => {
    const close = p.frameLocator('iframe').getByText('Close');
    await close.waitFor();
    const inner = p.frames().find((f) => f.url().startsWith(host));
    await inner.evaluate(() => {
      window.presses = 0;
      window.addEventListener('click', () => window.presses++, true);
    });
    for (let tries = 1; ; tries++) {
      await close.click();
      if (await p.locator('iframe').waitFor({ state: 'detached', timeout: 1500 }).then(() => true, () => false)) return;
      const arrived = await inner.evaluate(() => window.presses);
      if (arrived || tries === 3) throw new Error(`The ad did not close: press ${tries}, ${arrived} arrived`);
      console.log(`    (the browser dropped press ${tries} on "Close")`);
    }
  };
  const step = async (name, work) => {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Stuck: ${name}`)), 20_000); });
    await Promise.race([work(), late]);
    clearTimeout(timer);
    console.log(`ok  ${name}`);
  };

  await step('a no contacts nobody, not even the ad host', async () => {
    await press('#break');
    await log('no ad');
    await press('#no');
    await log('no ads');
    assert.equal(hostRequests.length, 0);
  });
  await step('a yes, then a no in the consent window, is a no in the game too', async () => {
    await press('#yes');
    await frame.getByText('Refuse').click();
    await log('no ads');
    assert.equal(await page.evaluate(() => preference.answer.choice), 'denied');
    assert.equal(await page.evaluate(() => preference.leftovers), false);
  });
  await step('a later yes is asked in full', async () => {
    await press('#yes');
    await frame.getByText('Accept').click();
    await log('consent: granted');
    assert.equal(await frames(), 0);
  });
  await step('an ad opens, closes and leaves the page', async () => {
    await press('#break');
    await closeAd(page);
    await log('back in the game');
    assert.equal(await frames(), 0);
  });
  await step('the ad cannot reach the save', async () => {
    await press('#break');
    await frame.getByText('Close').waitFor();
    const inner = page.frames().find((f) => f.url().startsWith(host));
    assert.equal(await inner.evaluate(() => { try { return window.parent.localStorage.save; } catch { return 'blocked'; } }), 'blocked');
    assert.equal(await inner.evaluate(() => { try { window.top.location.href = 'about:blank'; return 'moved'; } catch { return 'blocked'; } }), 'blocked');
    await closeAd(page);
    await log('back in the game');
  });
  await step('moving on takes the ad off the screen at once', async () => {
    const left = await page.evaluate(async () => {
      const over = new AbortController();
      const ad = await breaks.request({ signal: over.signal });
      const shown = ad.show();
      over.abort();
      await shown;
      return document.querySelectorAll('iframe').length;
    });
    assert.equal(left, 0);
  });
  await step('a no and a new yes in another tab do not bring the old consent back', async () => {
    const other = await context.newPage();
    await other.goto(address);
    await other.evaluate(() => { preference.choose('denied'); preference.choose('granted'); }); // the ad host was never told
    await other.close();
    await press('#break');
    await log('no ad (asking)');
  });
  await step('a consent window left open in one tab cannot answer for a new yes in another', async () => {
    await press('#yes');
    await frame.getByText('Accept').waitFor();
    const other = await context.newPage();
    await other.goto(address);
    await other.evaluate(() => { preference.choose('denied'); preference.choose('granted'); });
    await log('consent: none'); // the first tab's window closed by itself
    assert.equal(await frames(), 0);
    assert.equal(await other.evaluate(async () => (await breaks.request({ signal: new AbortController().signal })) && 'an ad'), null);
    await other.close();
  });
  await step('what a platform remembers in one tab, or in a cookie, cannot answer for a new yes', async () => {
    await press('#yes');
    await frame.getByText('Accept').click();
    await log('consent: granted');
    // this tab's own session, and a cookie that is hard to remove
    await press('#break');
    await frame.getByText('Close').waitFor();
    assert.equal(await page.frames().find((f) => f.url().startsWith(host)).evaluate(() => {
      sessionStorage.setItem('stand-in-platform', 'granted');
      document.cookie = '__Host-one=1; Path=/; Secure; SameSite=None';
      document.cookie = '__Host-two=1; Path=/; Secure; SameSite=None; Partitioned';
      return document.cookie.match(/__Host-/g)?.length;
    }), 2);
    await closeAd(page);
    await log('back in the game');
    const other = await context.newPage();
    await other.goto(address);
    assert.equal(await other.evaluate(async () => {
      preference.choose('denied');
      const forgotten = await breaks.forget();
      preference.choose('granted');
      return `${forgotten} ${await breaks.request({ signal: new AbortController().signal })} ${breaks.consent}`;
    }), 'true null asking');
    await other.close();
    await press('#break');
    await log('no ad');
    const cookies = await context.cookies(host);
    assert.deepEqual(cookies.filter((c) => c.name.startsWith('__Host')), []);
  });
  await step('forgetting clears the ad host and nothing of the game', async () => {
    await press('#yes');
    await frame.getByText('Accept').click();
    await log('consent: granted');
    await press('#no');
    await log('no ads');
    const inner = await context.newPage();
    await inner.goto(`${host}/breaks.html`);
    assert.deepEqual(await inner.evaluate(() => [localStorage.length, document.cookie]), [0, '']);
    await inner.close();
    assert.equal(await page.evaluate(() => localStorage.save), 'level 9');
  });
  await step('no other page can frame the ad host', async () => {
    // the same frame, told that its parent is the game it may talk to: only the server's policy differs
    const knock = async (parent) => {
      const p = await context.newPage();
      await p.goto(`${parent}/game.html`);
      const got = await p.evaluate((url) => new Promise((done) => {
        const f = document.createElement('iframe');
        window.addEventListener('message', () => done('answered'), { once: true });
        f.src = url;
        document.body.append(f);
        setTimeout(() => done('silent'), 1500);
      }), `${host}/breaks.html?game=${encodeURIComponent(parent)}#id`);
      await p.close();
      return got;
    };
    assert.deepEqual(await Promise.all([knock(game), knock(stranger)]), ['answered', 'silent']);
  });
  await step('the in-page stand-ins do not rely on a storage that drops what they write, or keeps what they remove', async () => {
    const run = page.evaluate(async () => {
      const { PretendBreaks } = await import('/dist/pretend.js');
      const items = new Map();
      const storage = { fault: null, getItem: (k) => items.get(k) ?? null, setItem(k, v) { if (this.fault !== 'dropping') items.set(k, v); }, removeItem(k) { if (this.fault !== 'stuck') items.delete(k); } };
      const breaks = new PretendBreaks({
        yes: () => 'a', storage, key: 'pretend', outcome: 'fill',
        words: { consent: 'Pretend consent', refuse: 'Refuse', accept: 'Accept', break: 'Pretend ad', close: 'Close' },
      });
      const signal = new AbortController().signal;
      storage.fault = 'dropping';
      const dropped = await breaks.confirm();
      storage.fault = null;
      const kept = await breaks.confirm();
      const waiting = breaks.request({ signal });
      items.clear(); // another tab, while it waits
      const gone = [await waiting, breaks.consent];
      items.set('pretend', 'a granted');
      const ad = await breaks.request({ signal });
      items.clear(); // and once it is ready
      await ad.show();
      const shown = [document.querySelectorAll('#pretend-break').length, breaks.consent];
      items.set('pretend', 'a granted');
      storage.fault = 'stuck';
      const stuck = await breaks.forget();
      storage.fault = null;
      return [dropped, kept, gone, shown, stuck, await breaks.forget()];
    });
    for (let i = 0; i < 2; i++) await page.locator('#pretend-consent').getByText('Accept').click();
    assert.deepEqual(await run, ['none', 'granted', [null, 'none'], [0, 'none'], false, true]);
  });
  await step('the in-page stand-ins go when another tab says no, like the frame', async () => {
    const run = page.evaluate(async () => {
      const { PretendBreaks } = await import('/dist/pretend.js');
      let yes = 'a';
      const breaks = new PretendBreaks({
        yes: () => yes, storage: localStorage, key: 'pretend', outcome: 'fill',
        words: { consent: 'Pretend consent', refuse: 'Refuse', accept: 'Accept', break: 'Pretend ad', close: 'Close' },
      });
      const signal = new AbortController().signal;
      const asked = breaks.confirm();
      setTimeout(() => { yes = null; }, 50);
      const answer = await asked;
      yes = 'b';
      localStorage.setItem('pretend', 'b granted');
      const ad = await breaks.request({ signal });
      const shown = ad.show();
      const up = document.querySelectorAll('#pretend-break').length;
      localStorage.removeItem('pretend');
      await shown;
      return [answer, up, breaks.consent, document.querySelectorAll('dialog').length];
    });
    assert.deepEqual(await run, ['none', 1, 'none', 0]);
  });
  await step('the in-page stand-ins ask, show and forget', async () => {
    const run = page.evaluate(async () => {
      const { PretendBreaks } = await import('/dist/pretend.js');
      let yes = 'a';
      const breaks = new PretendBreaks({
        yes: () => yes, storage: localStorage, key: 'pretend', outcome: 'fill',
        words: { consent: 'Pretend consent', refuse: 'Refuse', accept: 'Accept', break: 'Pretend ad', close: 'Close' },
      });
      const signal = new AbortController().signal;
      const early = await breaks.request({ signal });
      const consent = await breaks.confirm();
      const again = await breaks.confirm();
      await (await breaks.request({ signal })).show();
      yes = 'b';
      const other = await breaks.request({ signal });
      await breaks.forget();
      return [early, consent, again, other, breaks.consent, localStorage.getItem('pretend'), typeof window.__tcfapi];
    });
    await page.locator('#pretend-consent').getByText('Accept').click();
    await page.locator('#pretend-break').getByText('Close').click();
    assert.deepEqual(await run, [null, 'granted', 'granted', null, 'none', null, 'undefined']);
  });

  // Our own consent window. Each journey is a new player with a browser context of its own, so three run at a time.
  const journeys = [];
  const own = (name, work) => void journeys.push(() => journey(name, work));
  const journey = async (name, work) => {
    const player = await browser.newContext({ viewport: { width: 375, height: 690 } });
    player.setDefaultTimeout(8000);
    await player.route('**/*', guard);
    /** What the ad source was told to do, in any tab. */
    const source = [];
    player.on('console', (m) => { if (m.text().startsWith('stand-in source')) source.push(m.text().split(': ')[1]); });
    const tab = async (extra = '') => {
      const p = await player.newPage();
      await p.goto(`${game}/game.html?host=${encodeURIComponent(`${host}/breaks.html?own&game=${encodeURIComponent(game)}${extra}`)}`);
      const inside = p.frameLocator('iframe');
      return {
        page: p, inside,
        press: (id) => p.locator(id).click(),
        log: (text) => p.locator('#log', { hasText: text }).waitFor(),
        /** Once the window takes presses. */
        answer: async (label) => {
          await inside.getByRole('dialog').waitFor();
          await p.waitForTimeout(600);
          await inside.getByRole('button', { name: label }).click();
        },
        inner: () => p.frames().find((f) => f.url().startsWith(host)),
      };
    };
    /** What the ad host holds, read in a frame inside the game, as browsers may keep a top-level page's storage apart. */
    const held = async (work = () => Object.keys(localStorage), arg) => {
      const p = await player.newPage();
      await p.goto(`${game}/game.html`);
      await p.evaluate((url) => new Promise((done) => {
        const f = document.createElement('iframe');
        f.onload = done;
        f.src = url;
        document.body.append(f);
      }), `${host}/breaks.html`);
      const value = await p.frames().find((f) => f.url().startsWith(host)).evaluate(work, arg);
      await p.close();
      return value;
    };
    try {
      await step(name, () => work({ player, tab, held, source }));
    } finally {
      await player.close();
    }
  };
  const KEY = 'playgama-consent-choice';

  own('our window: says who and what for, treats both answers alike, and presses nothing for the player', async ({ player, tab }) => {
    // the second half of a double tap: "Accept all" is pressed the moment it appears
    await player.addInitScript(() => new MutationObserver((_, watch) => {
      const accept = document.querySelectorAll('.consent-choice button')[1];
      if (accept) { watch.disconnect(); accept.click(); window.pressed = accept.textContent; }
    }).observe(document, { childList: true, subtree: true }));
    const t = await tab();
    await t.press('#yes');
    await t.inside.getByRole('dialog').waitFor();
    assert.equal(await t.inner().evaluate(() => window.pressed), 'Accept all');
    assert.equal(await t.inside.getByRole('dialog').count(), 1);
    const looks = await t.inner().evaluate(() => {
      const [refuse, accept, choose] = [...document.querySelectorAll('.consent-choice button')].map((b) => {
        const { backgroundColor, color, fontSize, fontWeight, borderColor } = getComputedStyle(b);
        const { width, height, top, bottom } = b.getBoundingClientRect();
        return { look: { backgroundColor, color, fontSize, fontWeight, borderColor, width: Math.round(width), height }, top, bottom };
      });
      return {
        alike: JSON.stringify(refuse.look) === JSON.stringify(accept.look), sameRow: refuse.top === accept.top, tall: refuse.look.height,
        seen: choose.bottom <= innerHeight, sideways: document.documentElement.scrollWidth > innerWidth,
        focus: document.activeElement.tagName, language: document.querySelector('.consent-choice').lang,
        ticked: document.querySelectorAll('input:checked').length, links: [...document.querySelectorAll('a[target]')].map((a) => `${a.href} ${a.target} ${a.rel}`),
      };
    });
    assert.deepEqual({ ...looks, tall: looks.tall >= 48 }, {
      alike: true, sameRow: true, tall: true, seen: true, sideways: false, focus: 'H1', language: 'en', ticked: 0,
      links: ['ads', 'counter', 'games'].map((n) => `https://${n}.example/privacy _blank noopener noreferrer`),
    });
    if (process.env.SHOTS) await t.page.screenshot({ path: `${process.env.SHOTS}/own-window.png` });
  });
  own('our window: the keyboard starts in it, does not reach the game behind it, and goes back afterwards', async ({ tab }) => {
    const t = await tab();
    await t.press('#yes');
    await t.inside.getByRole('dialog').waitFor();
    const at = () => t.page.evaluate(() => document.activeElement.tagName + document.activeElement.id);
    assert.equal(await at(), 'IFRAME');
    for (const key of ['Shift+Tab', 'Shift+Tab', 'Tab', 'Tab', 'Tab']) {
      await t.page.keyboard.press(key);
      assert.ok(['IFRAME', 'BODY'].includes(await at()), `${key}: ${await at()}`);
    }
    await t.answer('Refuse all');
    await t.log('no ads');
    await t.page.waitForFunction(() => document.activeElement.id === 'yes');
  });
  own('our window: a no is one press, and a no in the game too', async ({ tab, held }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Refuse all');
    await t.log('no ads');
    assert.equal(await t.page.evaluate(() => preference.answer.choice), 'denied');
    assert.deepEqual(await held(), []);
  });
  own('our window: one purpose is not enough, all of them are, by keyboard too', async ({ tab }) => {
    const t = await tab();
    await t.press('#yes');
    for (const name of ['Store and read data', 'Count ads']) await t.inside.getByText(name, { exact: true }).click({ force: true }); // ticks nothing unseen
    await t.answer('Choose by purpose');
    assert.equal(await t.inside.locator('input:checked').count(), 0);
    await t.inside.getByLabel('Count ads').check();
    if (process.env.SHOTS) await t.page.screenshot({ path: `${process.env.SHOTS}/own-purposes.png` });
    await t.inside.getByRole('button', { name: 'Save my choice' }).click();
    await t.log('no ads');
    await t.press('#yes');
    await t.answer('Choose by purpose');
    await t.page.keyboard.press('Space'); // the first purpose has the focus
    await t.inside.getByLabel('Count ads').check();
    await t.inside.getByRole('button', { name: 'Save my choice' }).click();
    await t.log('consent: granted');
  });
  own('our window: a yes leaves a record on the ad host only, and is not asked again', async ({ tab, held, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    const [record, digest] = await held(async (key) => {
      const { noticeDigest } = await import('/dist/choice.js');
      const { notice } = await import('/notice.js');
      return [JSON.parse(localStorage.getItem(key)), await noticeDigest(notice('1'))];
    }, KEY);
    assert.ok(Math.abs(Date.now() - record.at) < 60_000);
    assert.deepEqual({ ...record, at: 0, until: record.until - record.at }, { choice: 'granted', accepted: ['device', 'measure'], at: 0, until: 180 * 24 * 60 * 60 * 1000, version: '1', digest, language: 'en', release: version });
    assert.deepEqual(await t.page.evaluate(() => Object.keys(localStorage)), ['example-choice']);
    assert.deepEqual(source, []); // the question alone contacts no ad source
    const later = await tab();
    await later.press('#break');
    await later.inside.getByText('Close').waitFor();
    assert.ok(source.includes('request')); // so that the empty lists elsewhere mean something
    assert.equal(await later.inner().evaluate(() => typeof window.__tcfapi), 'undefined'); // nobody is told it is a certified platform
    await closeAd(later.page);
    await later.log('back in the game');
  });
  own('our window: a changed notice or an old answer is asked again, and gives no ad meanwhile', async ({ tab, held, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    const record = await held((key) => localStorage.getItem(key), KEY);
    const changed = await tab('&notice=2');
    await changed.press('#break');
    await changed.log('no ad (asking)');
    const { at, until, ...rest } = JSON.parse(record);
    const age = (days) => held(([key, text]) => localStorage.setItem(key, text), [KEY, JSON.stringify({ ...JSON.parse(record), at: at - days * 24 * 60 * 60 * 1000, until: until - days * 24 * 60 * 60 * 1000 })]);
    assert.equal(rest.choice, 'granted');
    await age(181);
    await t.press('#break');
    await t.log('no ad (asking)');
    assert.deepEqual(source, []);
    await age(179); // so that it was the age, and nothing else
    await t.press('#break');
    await closeAd(t.page);
    await t.log('back in the game');
  });
  own('our window: a newer answer in another tab ends an older one that is under way', async ({ tab }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    const other = await tab('&notice=2');
    const refused = other.page.evaluate(() => breaks.confirm()); // the same yes in the game, which hears nothing of this no
    await other.answer('Refuse all');
    assert.equal(await refused, 'refused');
    await t.log('back in the game');
    assert.equal(await t.page.locator('iframe').count(), 0);
  });
  own('our window: a no in another tab takes the ad away and leaves no record', async ({ tab, held }) => {
    const t = await tab();
    await t.page.evaluate(() => localStorage.setItem('save', 'level 9'));
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    const other = await tab();
    await other.press('#no');
    await other.log('no ads');
    await t.log('back in the game');
    assert.equal(await t.page.locator('iframe').count(), 0);
    assert.deepEqual(await held(), []);
    assert.equal(await t.page.evaluate(() => localStorage.save), 'level 9');
    await t.press('#yes'); // and a new yes is asked in full
    await t.answer('Accept all');
    await t.log('consent: granted');
  });
  own('a no that the browser silently fails to write still ends the older yes, on later visits too', async ({ tab, held, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    await t.page.evaluate(() => { Storage.prototype.setItem = () => {}; });
    await t.press('#no');
    await t.log('no ads');
    assert.deepEqual(await held(), []);
    const later = await tab();
    assert.equal(await later.page.evaluate(() => preference.yes()), null);
    await later.press('#break');
    await later.log('no ad');
    assert.deepEqual(source, []);
  });
  own('our window: without storage there is no yes', async ({ player, tab }) => {
    await player.addInitScript((origin) => {
      if (location.origin === origin) Storage.prototype.setItem = () => { throw new Error('full'); };
    }, host);
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: none');
    await t.press('#break');
    await t.log('no ad');
  });
  for (const who of ['no', 'unknown']) {
    own(`who may see ads is "${who}": no question, no ad, nothing stored`, async ({ tab, held, source }) => {
      const t = await tab(`&who=${who}`);
      await t.press('#yes');
      await t.log('consent: none');
      await t.press('#break');
      await t.log('no ad');
      assert.deepEqual(await held(), []);
      assert.equal(await held(() => document.cookie), '');
      assert.deepEqual(source, []);
    });
  }
  own('our window: on every small phone, in French, the purposes, the effect of a no and the way to the list are in view', async ({ tab }) => {
    const { texts: { fr } } = (await import('../example/notice.js')).notice('1');
    const wanted = [fr.title, `${fr.recipients} (2)`, ...Object.values(fr.purposes).flatMap((p) => [p.name, p.detail]), fr.needed, fr.refusing];
    const t = await tab('&language=fr');
    await t.press('#yes');
    await t.inside.getByRole('dialog').waitFor();
    for (const [width, height] of [[320, 480], [320, 568], [320, 640], [360, 560], [360, 640], [375, 667], [375, 690], [375, 701], [320, 701], [320, 720], [340, 701], [360, 740], [375, 761], [414, 896]]) {
      await t.page.setViewportSize({ width, height });
      const out = await t.inner().evaluate(async ([texts, width]) => {
        while (innerWidth !== width) await new Promise(requestAnimationFrame);
        const answers = document.querySelector('.consent-choice .answers').getBoundingClientRect();
        const all = [...document.querySelectorAll('.consent-choice .text :is(h1, p, a, strong)')];
        return [
          ...texts.filter((text) => !(all.find((e) => e.textContent === text)?.getBoundingClientRect().bottom <= answers.top)),
          ...(answers.bottom > innerHeight || document.documentElement.scrollWidth > innerWidth ? ['the answers do not fit'] : []),
        ];
      }, [wanted, width]);
      if (process.env.SHOTS) await t.page.screenshot({ path: `${process.env.SHOTS}/fr-${width}x${height}.png` });
      assert.deepEqual(out, [], `${width}x${height}`);
    }
  });
  own('a player who may not see ads loses a consent window still open in another tab, and nothing is kept', async ({ tab, held }) => {
    const t = await tab();
    await t.press('#yes');
    await t.inside.getByRole('dialog').waitFor();
    const other = await tab('&who=no');
    await other.press('#break');
    await other.log('no ad');
    await t.log('consent: none');
    assert.equal(await t.page.locator('iframe').count(), 0);
    assert.deepEqual(await held(), []);
  });
  own('and also when the ad host\'s storage is full', async ({ tab, held }) => {
    const t = await tab();
    await t.press('#yes');
    await t.inside.getByRole('dialog').waitFor();
    await held(() => {
      for (let size = 1 << 20, n = 0; size >= 1; ) {
        try { localStorage.setItem(`filler${n++}`, 'x'.repeat(size)); } catch { size = Math.floor(size / 2); }
      }
      try { localStorage.setItem('playgama-consent-ended', 'x'); } catch { return; }
      throw new Error('not full');
    });
    const other = await tab('&who=no');
    await other.press('#break');
    await other.log('no ad');
    await t.log('consent: none');
    assert.deepEqual(await held(), []);
  });
  own('our window: closed before the game heard the no, it does not ask the same question again', async ({ tab, held }) => {
    const t = await tab();
    // the game goes away at the very moment of the answer. First in line, so before the game's own listener
    await t.page.evaluate(() => window.addEventListener('message', (e) => e.data.state === 'refused' && e.stopImmediatePropagation(), true));
    await t.press('#yes');
    await t.answer('Refuse all');
    await t.page.close();
    assert.ok((await held()).includes(KEY));
    const later = await tab();
    assert.equal(await later.page.evaluate(() => breaks.confirm()), 'refused');
  });
  own('a player who may no longer see ads loses the ad on screen in another tab too', async ({ tab, held }) => {
    const t = await tab();
    await t.press('#yes');
    await t.answer('Accept all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    const other = await tab('&who=no');
    await other.press('#break');
    await other.log('no ad');
    await t.log('back in the game');
    assert.deepEqual(await held(), []);
  });

  // Stape and the separate consent for Playgama, with a fake Stape that has the documented shape.
  const stape = (name, work) => own(name, async ({ player, source }) => {
    const loads = [];
    player.on('request', (r) => { if (r.url().includes('fake-stape')) loads.push(r.url()); });
    const tab = async (extra = '') => {
      const p = await player.newPage();
      await p.goto(`${near}/game.html?host=${encodeURIComponent(`${nearHost}/tests/browser/stape.html?game=${encodeURIComponent(near)}${extra}`)}`);
      const inside = p.frameLocator('iframe');
      return {
        page: p, inside,
        press: (id) => p.locator(id).click(),
        log: (text) => p.locator('#log', { hasText: text }).waitFor().catch(async () => {
          throw new Error(`Waited for "${text}", but the game says "${await p.locator('#log').textContent()}"`);
        }),
        ours: async (label) => {
          await inside.getByRole('dialog').waitFor();
          await p.waitForTimeout(600);
          await inside.getByRole('button', { name: label }).click();
        },
        // once the game has heard that the window is up: a machine can answer before that, a person can't
        theirs: async (label) => {
          await inside.getByText('Fake Stape window').waitFor(); // our own window was `asking` too
          await p.waitForFunction(() => breaks.consent === 'asking');
          await inside.getByText(label, { exact: true }).click();
        },
      };
    };
    await work({ player, tab, source, loads });
  });
  const cookies = async (player) => (await player.cookies()).map((c) => `${c.name} ${c.domain}`).sort();

  stape('Stape: a no to Playgama loads nothing from Stape', async ({ player, tab, source, loads }) => {
    const t = await tab();
    await t.press('#yes');
    await t.ours('Refuse all');
    await t.log('no ads');
    assert.deepEqual([loads, source, await cookies(player)], [[], [], []]);
  });
  for (const label of ['Reject all', 'Without vendor 9']) {
    stape(`Stape: "${label}" there is a no in the game, and clears both answers`, async ({ player, tab, source, loads }) => {
      const t = await tab();
      await t.press('#yes');
      await t.ours('Accept all');
      await t.theirs(label);
      await t.log('no ads');
      assert.equal(await t.page.evaluate(() => preference.answer.choice), 'denied');
      assert.equal(await t.page.evaluate(() => preference.leftovers), false);
      assert.equal(loads.length, 1);
      assert.deepEqual([source, await cookies(player)], [[], []]);
      await t.press('#yes'); // and a new yes is asked in full
      await t.ours('Accept all');
      await t.theirs('Allow all');
      await t.log('consent: granted');
    });
  }
  stape('Stape: two answers lead to an ad, last until the next visit, and go with a no in the game', async ({ player, tab, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    assert.deepEqual(source, []);
    assert.deepEqual(await cookies(player), ['euconsent-v2 breaks.game.localhost', 'stape_consent breaks.game.localhost']);
    await t.page.close();
    const later = await tab();
    await later.press('#break');
    await later.inside.getByText('Close').waitFor();
    assert.deepEqual(source, ['prepare', 'request']);
    const other = await tab();
    await other.press('#no');
    await other.log('no ads');
    await later.log('back in the game');
    assert.deepEqual(await cookies(player), []);
    await other.press('#break');
    await other.log('no ad');
    await other.press('#yes');
    await other.ours('Accept all');
    await other.inside.getByText('Fake Stape window').waitFor();
    assert.equal(source.length, 2);
  });
  // each withdraws in a second tab while an ad is up in the first, which is never loaded again
  const elsewhere = {
    'reset through Stape': (frame) => frame.evaluate(() => __stapeCmp.reset()),
    'a no given to Stape': (frame) => frame.evaluate(() => __stapeCmp.reject()),
    'a part refused in Stape, with the same string': (frame) => frame.evaluate(() => {
      const [, value] = document.cookie.match(/stape_consent=([^;]*)/);
      const next = { ...JSON.parse(decodeURIComponent(value)), decision: 'partial', timestamp: Date.now() };
      document.cookie = `stape_consent=${encodeURIComponent(JSON.stringify(next))}; Path=/; SameSite=Lax; Max-Age=3600`;
    }),
    'its cookies gone, with nothing of ours running there': (frame) => frame.evaluate(() => {
      for (const name of ['stape_consent', 'euconsent-v2']) document.cookie = `${name}=; Path=/; Max-Age=0`;
    }),
  };
  for (const [name, withdraw] of Object.entries(elsewhere)) {
    stape(`Stape: ${name} in another tab takes the ad off this one without a reload`, async ({ player, tab, source, loads }) => {
      const t = await tab();
      await t.press('#yes');
      await t.ours('Accept all');
      await t.theirs('Allow all');
      await t.log('consent: granted');
      await t.press('#break');
      await t.inside.getByText('Close').waitFor();
      const other = await player.newPage();
      await other.goto(`${near}/game.html`);
      const running = !name.startsWith('its cookies');
      await other.evaluate(([url, id]) => new Promise((done) => {
        const f = document.createElement('iframe');
        f.onload = done;
        f.src = `${url}#${id}`;
        document.body.append(f);
      }), [running ? `${nearHost}/tests/browser/only-stape.html` : `${nearHost}/nothing`, 'x']);
      const frame = other.frames().find((f) => f.url().startsWith(nearHost));
      if (running) await frame.waitForFunction(() => window.__stapeCmp?.reset);
      await withdraw(frame);
      const from = Date.now();
      await t.log('back in the game');
      assert.ok(Date.now() - from < 3000);
      assert.equal(await t.page.locator('iframe').count(), 0);
      const before = [source.length, loads.length];
      await t.press('#break'); // asks the ad host again, and gets nothing
      await t.log('no ad');
      assert.deepEqual([source.length, loads.length], [before[0], before[1] + 1]);
    });
  }
  stape('Stape: withdrawn during a break, that is a no in the game, and a new yes counts', async ({ player, tab, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    await t.page.frames().find((f) => f.url().startsWith(nearHost)).evaluate(() => __stapeCmp.reset());
    await t.log('no ads');
    assert.equal(await t.page.evaluate(() => preference.answer.choice), 'denied');
    assert.deepEqual(await cookies(player), []);
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    assert.equal(source.length, 4);
  });
  for (const full of [false, true]) stape(`Stape: a yes that ends during an ad stays ended when the clock goes back${full ? ', with a full storage too' : ''}, and a new one counts`, async ({ player, tab, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    await t.press('#break');
    await t.inside.getByText('Close').waitFor();
    await t.page.frames().find((f) => f.url().startsWith(nearHost)).evaluate((fill) => {
      for (let size = fill ? 2 ** 22 : 0; size; size >>= 1) {
        try {
          for (let i = 0; ; i++) localStorage.setItem(`filler ${size} ${i}`, 'x'.repeat(size));
        } catch { /* a smaller piece may still fit */ }
      }
      const { now } = Date;
      Date.now = () => now() + 3_601_000;
    }, full);
    await t.log('back in the game');
    assert.equal((await cookies(player)).length, 2);
    await t.press('#break'); // in a new frame, with the right time
    await t.log('no ad');
    assert.deepEqual(source, ['prepare', 'request']);
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
  });
  stape('Stape: when it is down, one break waits and the next ones go straight on', async ({ player, tab, source }) => {
    const t = await tab();
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    await player.route('**/fake-stape.js*', (route) => route.abort());
    await t.press('#break');
    await t.log('no ad');
    const from = Date.now();
    await t.press('#break');
    await t.log('no ad');
    assert.ok(Date.now() - from < 1000);
    assert.equal(await t.page.locator('iframe').count(), 0);
    assert.deepEqual(source, []);
  });
  stape('Stape: set to all subdomains, a withdrawal is not said to be done, and no later yes counts', async ({ tab, source }) => {
    const t = await tab('&all');
    await t.press('#yes');
    await t.ours('Accept all');
    await t.theirs('Allow all');
    await t.log('consent: granted');
    await t.press('#no');
    await t.log('no ads');
    assert.equal(await t.page.evaluate(() => preference.leftovers), true);
    await t.press('#yes');
    await t.log('consent: none');
    await t.press('#break');
    await t.log('no ad');
    assert.deepEqual(source, []);
  });
  stape('Stape: without the standard interface there is no consent', async ({ tab, source }) => {
    const t = await tab('&silent');
    await t.press('#yes');
    await t.ours('Accept all');
    await t.log('consent: none');
    assert.deepEqual(source, []);
  });
  await Promise.all([1, 2, 3].map(async () => { while (journeys.length) await journeys.shift()(); }));
  assert.deepEqual(outside, []);
  console.log('ok  nothing outside the two pages was requested');
} finally {
  await browser.close();
  servers.forEach((s) => s.close());
}
