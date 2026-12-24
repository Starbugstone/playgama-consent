// Both halves in a real browser, on two origins, with the stand-ins of example/. Needs `npm run build` first, and Chrome
// (or a Playwright browser: set BROWSER_CHANNEL to an empty string).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript' };
const serve = async (headers) => {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      const body = await readFile(root + (path.startsWith('/dist/') ? path : `/example${path}`));
      res.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/plain', ...headers() }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return server;
};

let game = '';
const servers = [await serve(() => ({})), await serve(() => ({ 'content-security-policy': `frame-ancestors ${game}` }))];
game = `http://127.0.0.1:${servers[0].address().port}`;
// another site as well as another port, so cookies are apart too
const host = `http://localhost:${servers[1].address().port}`;

const channel = process.env.BROWSER_CHANNEL ?? 'chrome';
const browser = await chromium.launch(channel ? { channel } : {});
try {
  const context = await browser.newContext({ viewport: { width: 375, height: 690 } });
  context.setDefaultTimeout(8000);
  const outside = [];
  await context.route('**/*', (route) => {
    const { origin } = new URL(route.request().url());
    if (origin === game || origin === host) return route.continue();
    outside.push(route.request().url());
    return route.abort();
  });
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
  const step = async (name, work) => { await work(); console.log(`ok  ${name}`); };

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
    await frame.getByText('Close').click();
    await log('back in the game');
    assert.equal(await frames(), 0);
  });
  await step('the ad cannot reach the save', async () => {
    await press('#break');
    await frame.getByText('Close').waitFor();
    const inner = page.frames().find((f) => f.url().startsWith(host));
    assert.equal(await inner.evaluate(() => { try { return window.parent.localStorage.save; } catch { return 'blocked'; } }), 'blocked');
    assert.equal(await inner.evaluate(() => { try { window.top.location.href = 'about:blank'; return 'moved'; } catch { return 'blocked'; } }), 'blocked');
    await frame.getByText('Close').click();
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
    await frame.getByText('Close').click();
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
    const got = await page.evaluate((url) => new Promise((done) => {
      const f = document.createElement('iframe');
      window.addEventListener('message', () => done('answered'), { once: true });
      f.src = url;
      document.body.append(f);
      setTimeout(() => done('silent'), 700);
    }), `${host}/breaks.html?game=https%3A%2F%2Fother.example#id`);
    assert.equal(got, 'silent');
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
  assert.deepEqual(outside, []);
  console.log('ok  nothing outside the two pages was requested');
} finally {
  await browser.close();
  servers.forEach((s) => s.close());
}
