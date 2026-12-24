# playgama-consent

Consent and isolation for one kind of ad in a browser game: a full-screen [Playgama](https://playgama.com) interstitial,
requested by hand. Plain TypeScript, no framework and no dependencies.

- **No contact before a yes.** The game asks first. Until the player says yes, not even your own ad host is contacted.
- **The game's question is not consent.** Consent comes from a window on the ad host: that of a platform registered with IAB
  Europe, read through the standard `__tcfapi`, or [this package's own](#our-own-consent-window). The two are never passed off
  as each other, and an ad source runs only with the kind that it documents. Playgama's SDK documents the first one only.
- **Outside code never runs in the game's page.** The consent platform, Playgama's SDK and the ad run in a frame on a host
  of their own. They can't read a save, and removing the frame ends an ad at once.
- **Only for players you may show ads to.** Your own rule runs first, on every visit. "I don't know" is a no.
- **Anything unclear is a no.** An unknown, malformed, expired or withdrawn answer gives no ad.

This is not a certified consent platform and does not make a game compliant by itself. Where, when and how often an ad may
appear, the wording and the buttons stay in your game.

## Install

Each release has a packed file. Your lock file pins its hash, and no Git, token or registry account is needed.

```sh
npm install --save-exact https://github.com/Starbugstone/playgama-consent/releases/download/v0.3.0/playgama-consent-0.3.0.tgz
```

| Import | Runs on | Holds |
| --- | --- | --- |
| `playgama-consent` | the game | `StoredPreference`, `BreakFrame` |
| `playgama-consent/host` | the ad host only | `serveFrame`, `StapePlatform`, `TcfPlatform`, `PlaygamaSource` |
| `playgama-consent/choice` | the ad host only | `ChoicePlatform`, `noticeDigest`, `gapsIn` |
| `playgama-consent/pretend` | previews and tests | `PretendBreaks`, `ScriptedBreaks` |

The first and the third hold no Playgama address and no IAB interface, and lead to none. CI checks that.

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

1. **The player answers your question.** Call `preference.choose('granted')` or `choose('denied')`. `false` means
   that the browser didn't keep the answer. Then it is a no until the page closes, whatever the player chose: a yes that is on
   record nowhere couldn't be taken back in another tab. The package also tries to remove an older yes.
2. **After a yes that was kept**, `await breaks.confirm()`. The platform's window opens in the frame if it has to ask. When it returns
   `'refused'`, record that as a no in your game too.
3. **At a break**, `const ad = await breaks.request({ signal })`, then `await ad?.show()`. `null` means no ad, whatever the
   reason. Abort the signal when the player moves on. If `breaks.consent` is `'asking'` afterwards, the platform needs to ask
   again: call `confirm` at the next quiet moment. If it is `'refused'`, also after `show`, the player has withdrawn at the platform:
   record that as a no, as in step 4. Otherwise their next yes there could not count.
4. **After a no**, `if (preference.leftovers && await breaks.forget()) preference.cleared()`. If that fails, try again on a
   later visit.

Good to know:

- `yes` returns an id that differs for every yes. The ad host counts a grant only if the platform's window asked for that
  same id there, and clears itself first. If it can't clear itself, there is no question and no ad until it can. A no followed by a new yes is therefore always asked in full, even from another tab or after a failed
  `forget`.
- The host contacts the ad service only after your game has confirmed that its yes still stands. Both sides look again every
  second, so a yes or a consent that reaches its end takes the ad off the screen.
- A job that has lost its permission is over for good. Only a platform that checks its answer again (`pending`) is waited for,
  five seconds at most. An ad that should appear just then doesn't.
- A browser that neither writes nor removes can't keep a no for the next visit. The page still honours it, and `leftovers`
  stays true until `forget` has cleared the ad host. If that worked, an old yes that comes back is asked in full again before
  any ad.
- `request({ signal, when })` checks consent and loads the SDK first, and asks for the ad once `when` resolves.
- `patienceMs` is the longest silence: a frame that does not load, an `eligible` rule or a platform that says nothing, an ad that
  is asked for and does not come, or one that is shown and never draws. Once consent is confirmed, `when` may take as long as
  it likes.
- After such a silence, or when a platform was waited for and gave up by itself, `request` returns `null` at once for ten minutes, or until a `confirm` succeeds. A service that is down holds up
  one break, not all of them.
- A no in another tab ends the job here at once, an ad on screen included, as long as the choice is in `localStorage`.
- While a consent window or an ad is up, make the page behind it `inert` and give the frame the focus, so that a keyboard
  can't reach the game underneath. `example/game.js` shows one way.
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
  eligible: () => { /* may this player be offered ads? true, false, or null when unknown */ },
  source: new PlaygamaSource({ clid: '<your public client ID>', gameId: 'my-game' }),
  platform: new TcfPlatform({
    snippet: () => { /* the consent platform's own snippet, unchanged */ },
    playgama: async (api) => { /* the player's answer for Playgama itself: true, false, or null when unknown */ },
  }),
});
```

- **`eligible` is required and has no default.** It is where your approved policy on age goes. Anything but `true` means that
  nobody is asked, nothing is loaded and there is no ad; `false` also clears what the host holds and ends
  what other tabs are doing, an open consent window included. The rule runs once per job, so abort a job yourself if your answer changes meanwhile, and
  when "unknown" should end an earlier one. It has to answer within `patienceMs`. This package doesn't decide who your game is for, and doesn't check anyone's age: a player's own word about
  it proves nothing.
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

The host needs a name of its own, over `http` or `https`; another port is not enough, because ports share cookies. It stays part of its parent domain, so
an ad could still read and set cookies of that whole domain. Keep saves and logins out of such cookies. Only a separate
domain name avoids it altogether.

## With Stape

`StapePlatform` joins two consents: Stape's window, a platform registered with IAB Europe as number 506, for the companies on the IAB list,
and [our own window](#our-own-consent-window) for Playgama, which is not on that list. Our own window comes first, so a no there loads nothing from
Stape. [docs/stape.md](docs/stape.md) has the settings, the hosts, the checks and how to try one real ad.

An ad needs all of this, on top of [what counts as a yes](#on-the-ad-host) for any platform:

- both answers given on this page for this yes, or remembered from it;
- Stape's own decision, `granted` by the player, under GDPR with blocking consent and TCF on, with nothing turned off;
- 506 in the string and in the data, purpose 1 asked, and the list of vendors shown that TCF 2.3 requires;
- each company in `vendors` shown, allowed by the publisher, and accepted by the player.

A no on either side counts at once and for good. Stape doesn't tell tabs that are already open about a withdrawal, so the host keeps
looking whether its two cookies, `euconsent-v2` and `stape_consent`, still hold the very string and decision of the yes. If either is gone, expired
or different, the ad goes within seconds, and that yes is over. An answer seen to have expired is removed, so a clock set back doesn't revive it. If Stape's two interfaces disagree, or its scripts don't arrive within
ten seconds, there is no ad. If one of Stape's cookies is still there after the host was cleared, `forget` fails and no new yes counts.
That is what happens when Stape is set to keep the answer for all subdomains.

A no in the game removes Stape's cookies without telling Stape, because that would mean loading it once more. Its log of answers may therefore
hold the yes, and not the withdrawal.

## Our own consent window

`ChoicePlatform` asks the player itself: free, hosted by you, and with nobody else involved. It is not certified, offers no
`__tcfapi` and makes no consent string.

**It can't drive Playgama's SDK.** That SDK documents that it reads IAB TCF, and no other way to tell it an answer. `serveFrame`
therefore throws if you combine the two. A source of your own says which kinds it can work with in `accepts`: list `'own'`
only when the service documents how it respects such an answer.

```ts
import { ChoicePlatform } from 'playgama-consent/choice';

const platform = new ChoicePlatform({ notice, language: 'en', lastsMs: { granted: 180 * DAY, refused: 180 * DAY } });
```

`notice` is your text: who you are, every company that reads or stores data with a link to its policy, each purpose, what a
no changes, how to withdraw, which data is kept, for how long and where, and the player's rights. `example/notice.js` shows its
shape with invented facts. A notice with a gap makes the constructor throw. That finds empty lines, not untrue ones: whether it
is complete and correct is for you to check, with a lawyer if need be.

- **The window** gives "refuse" and "accept" the same look, size and place, and lets the player choose by purpose with nothing
  ticked. An ad needs every purpose, so leaving one out is a no. Presses in the first half second don't count, because they may
  belong to a double tap in the game.
- **The record** is stored on the ad host under `playgama-consent-choice`: the answer, the purposes, when it was given and when
  it ends, the notice's version and SHA-256, the language and this package's version. If it can't be stored, there is no
  consent. A record that isn't exactly as this package writes it is ignored, and one replaced in another tab stops counting.
  `platform.record` returns the answer in force.
- **It ends** after `lastsMs`, also while the page is open. A longer `lastsMs` later doesn't bring it back. It
  also ends when anything in the notice changes, in any language, and changing it back doesn't restore it.
- **To withdraw**, the player says no in the game, and `forget` clears the ad host, this record included. A new yes is asked in
  full.
- **As proof** it has limits. The record sits in the player's browser, where they can change it, and it is gone after a
  withdrawal. Nothing is sent to you. Dated copies of each notice, its `noticeDigest` and screenshots of the window can show
  what players were asked. They don't show that one particular player agreed. Whether that is enough is a question for whoever
  advises you on GDPR.

## Not verified

- Whether Playgama accepts a publisher's own consent on any plan, and which signal it would need.
- The window follows the [CNIL's recommendation](https://www.cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies) as we read
  it. No lawyer has checked it.
- No real ad has been requested through this package. Whether Playgama fills an ad inside such a frame, and whether it
  wants the frame's host or the game's host registered, is not documented.
- No real consent platform has been connected. The checks use a fake with the shape of Stape's documentation, which never mentions
  `__tcfapi` by name.
- Whether Playgama accepts a consent for itself that is outside the consent string, and which IAB vendors take part in its ads.
- The frame's `sandbox` allows scripts, its own storage and pop-ups. A real ad may need more.

## Try it, change it

```sh
npm ci
npm run check                     # types, tests, pack, and both halves in Chrome on two origins
BROWSER_CHANNEL= npm run check    # with Playwright's own Chromium
```

`example/` is the smallest game and ad host, with stand-ins for the platform and the ad. No check contacts Playgama or a
consent platform.

To release, set the version in `package.json` and `src/version.ts`, merge, and push a tag such as `v0.1.1`. The versions of the game and the ad
host must match in their first two numbers: otherwise they don't hear each other, and there is no ad. While you update one after
the other, players see no ads and `forget` fails until both are done.

## Licence

None chosen yet, so all rights are reserved. It is public for Starbugstone's own games.
