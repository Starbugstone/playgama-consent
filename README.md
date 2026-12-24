# playgama-consent

Consent and isolation for one kind of ad in a browser game: a full-screen [Playgama](https://playgama.com) interstitial,
requested by hand. Plain TypeScript, no framework and no dependencies.

- **No contact before a yes.** The game asks first. Until the player says yes, not even your own ad host is contacted.
- **The game's question is not consent.** Consent comes from a platform registered with IAB Europe, through the standard
  `__tcfapi`. This package reads that signal and never makes one.
- **Outside code never runs in the game's page.** The consent platform, Playgama's SDK and the ad run in a frame on a host
  of their own. They can't read a save, and removing the frame ends an ad at once.
- **Anything unclear is a no.** An unknown, malformed, expired or withdrawn answer gives no ad.

This is not a certified consent platform and does not make a game compliant by itself. Where, when and how often an ad may
appear, the wording and the buttons stay in your game.

## Install

Each release has a packed file. Your lock file pins its hash, and no Git, token or registry account is needed.

```sh
npm install --save-exact https://github.com/Starbugstone/playgama-consent/releases/download/v0.1.0/playgama-consent-0.1.0.tgz
```

| Import | Runs on | Holds |
| --- | --- | --- |
| `playgama-consent` | the game | `StoredPreference`, `BreakFrame` |
| `playgama-consent/host` | the ad host only | `serveFrame`, `TcfPlatform`, `PlaygamaSource` |
| `playgama-consent/pretend` | previews and tests | `PretendBreaks`, `ScriptedBreaks` |

The first import holds no Playgama address and leads to none. CI checks that.

## In the game

```ts
import { BreakFrame, StoredPreference } from 'playgama-consent';

const DAY = 24 * 60 * 60 * 1000;
const preference = new StoredPreference({
  storage: localStorage, key: 'my-game-choice', notice: 1, lastsMs: { granted: 180 * DAY, denied: 180 * DAY },
});
const breaks = new BreakFrame({
  url: 'https://breaks.my-game.example/',
  yes: preference.yes,
  patienceMs: 4000,
  mount: (frame, purpose) => { /* put it on the page, at its final size */ },
});
```

1. **The player answers your question.** Call `preference.choose('granted')` or `choose('denied')`.
2. **After a yes**, `await breaks.confirm()`. The platform's window opens in the frame if it has to ask. When it returns
   `'refused'`, record that as a no in your game too.
3. **At a break**, `const ad = await breaks.request({ signal })`, then `await ad?.show()`. `null` means no ad, whatever the
   reason. Abort the signal when the player moves on. If `breaks.consent` is `'asking'` afterwards, the platform needs to ask
   again: call `confirm` at the next quiet moment.
4. **After a no**, `if (preference.leftovers && await breaks.forget()) preference.cleared()`. If that fails, try again on a
   later visit.

Good to know:

- `yes` returns an id that differs for every yes. The ad host counts a grant only if the platform's window asked for that
  same id there. A no followed by a new yes is therefore always asked in full, even from another tab or after a failed
  `forget`.
- `request({ signal, when })` checks consent and loads the SDK first, and asks for the ad once `when` resolves.
- `patienceMs` is the longest silence: a frame that does not load, a platform that shows nothing, an ad that is asked for and
  does not come, or one that is shown and never draws.
- A no in another tab ends the job here at once, an ad on screen included, as long as the choice is in `localStorage`.
- `mount` gets `'consent'`, `'break'` or `'forget'`. The frame needs to be on screen and at its final size from the start.
  Moving it in the page loads it again.
- There is no time limit once the platform's window or an ad is on screen. Draw your own way out next to the frame, and
  abort the signal when it is pressed.
- If your game sends a Content-Security-Policy, add the ad host to `frame-src`.
- A game with its own store of choices can pass any `yes` function that returns a new id for every new yes.

## On the ad host

One host per game and stage, such as `breaks.my-game.example`. It serves this page and `ads.txt`, and nothing else: no
login, no save, no other content. `forget` clears its local and session storage, its IndexedDB databases, and its own
cookies at the root path. If the browser blocks storage there, the host gives no ad.

```ts
import { PlaygamaSource, TcfPlatform, serveFrame } from 'playgama-consent/host';

serveFrame({
  gameOrigin: 'https://my-game.example',
  source: new PlaygamaSource({ clid: '<your public client ID>', gameId: 'my-game' }),
  platform: new TcfPlatform({
    snippet: () => { /* the consent platform's own snippet, unchanged */ },
    playgama: async (api) => { /* the player's answer for Playgama itself: true, false, or null when unknown */ },
  }),
});
```

- **`playgama` is required.** Playgama is not on the IAB vendor list (version 190, 2026-12-17), so a consent string can't
  name it. The answer takes your platform's own call for vendors that you add.
- **The platform must keep its answer on this host only**, not in a cookie of the parent domain. An answer that survives
  `forget` is not believed for a new yes, so that player would never see an ad again.
- **What counts as a yes:** GDPR marked as applying, consent for this site only, a complete consent string less than 396 days old,
  and purposes 1, 2 and 7 (store and read data on the device, choose ads with limited data, measure ads) in both the string
  and the platform's data. Set the platform to ask every visitor.
- **The server** must let only the game frame the page: `Content-Security-Policy: frame-ancestors https://my-game.example`.
- **Playgama** needs the host registered in its dashboard and the host's own `/ads.txt`. Keep banner refresh and automatic
  interstitials off.

The host stays part of its parent domain, so an ad could still set cookies for that whole domain. Only a separate domain
name avoids that.

## Not verified

- No real ad has been requested through this package. Whether Playgama fills an ad inside such a frame, and whether it
  wants the frame's host or the game's host registered, is not documented.
- No real consent platform has been connected.
- The frame's `sandbox` allows scripts, its own storage and pop-ups. A real ad may need more.

## Try it, change it

```sh
npm ci
npm run check                     # types, tests, pack, and both halves in Chrome on two origins
BROWSER_CHANNEL= npm run check    # with Playwright's own Chromium
```

`example/` is the smallest game and ad host, with stand-ins for the platform and the ad. No check contacts Playgama or a
consent platform.

To release, set the version in `package.json`, merge, and push a tag such as `v0.1.1`. The versions of the game and the ad
host must match in their first two numbers.

## Licence

None chosen yet, so all rights are reserved. It is public for Starbugstone's own games.
