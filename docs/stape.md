# Using Stape's consent platform

How to set up the ad host with `StapePlatform`, and how to try one real ad by hand. Read from the public pages of Stape and
Playgama on 24 December 2026. **Nothing here has been tried with a real Stape container or a real ad yet.**

## What the player sees

1. The game's own question. A no ends it there.
2. Our own window about Playgama, on the ad host. A no ends it there, and nothing is loaded from Stape.
3. Stape's window, with the companies on the IAB list.

An ad needs all three. A no to any of them is a no in the game, and clears both answers. The player can take it back in the game at any
time.

Playgama has a window of its own because it is not on the IAB vendor list (version 190), so no consent string can name it. A
Stape category is not used: Stape's documentation lists purposes, vendors, features and Google's partners in its TCF window, and
doesn't say that the player sees a site's own categories there.

## The hosts

One host per game and stage, such as `breaks.my-game.example` for a game on `my-game.example`:

- **On the same site as the game.** Stape's cookies are `SameSite=Lax`, so a frame from another domain couldn't keep them.
- **Its own HTTPS certificate** and its own folder on the server, with the ad page, its script and `ads.txt`. Nothing else: no
  login, no save.
- **This header on the page**, with the game's exact address: `Content-Security-Policy: frame-ancestors https://my-game.example`.
- **`ads.txt` at its root**, with the line that Playgama's dashboard gives, and a `subdomain=` line for the host in the
  `ads.txt` of the root domain.
- **Registered in Playgama's dashboard.** Playgama asks for each subdomain that requests ads. Whether it goes by the frame's
  host or the game's is not documented, so register both.

## Settings in Stape

| Setting | Value | Why |
| --- | --- | --- |
| Consent scope | **This subdomain only** | With "All subdomains" one answer counts for every site of the domain, and a no in the game can't remove it. The package then refuses every new yes |
| Consent cookie name | `stape_consent`, the default | The package checks that it is gone after a withdrawal |
| IAB TCF | on | |
| Regulation and model | GDPR and blocking consent, for every visitor in the world | Anything else gives no ad |
| Purpose 1 | asked, not left out | |
| Publisher restrictions | none on purposes 1, 2 and 7 for a vendor you list | |
| Google partners, GPP, Google Consent Mode | off | Nothing here uses them |
| Categories | none for Playgama, none that is always on besides "necessary" | A category that is always on is not a consent |
| Enhanced ad blocker protection, Cookie Keeper | off | See below |
| Tags in both Tag Manager containers | none | The Custom Loader loads the web container too: no analytics, no pixels |

**Ad blockers.** Stape's platform needs its Custom Loader, and Stape describes that loader as a way to lessen the effect of ad
blockers. Whoever runs the site has to decide whether that is acceptable. A player whose blocker stops it gets no window and no ad.
The package never tries again or another way.

**Quota.** Each load of the platform is one request. The package loads it on the ad host only, after a yes about Playgama: once
for the question and once for each break with an ad.

**Several games.** The free plan has one platform per container. Check in the dashboard whether that one may serve all your ad
hosts, with separate answers.

## The page

```ts
import { ChoicePlatform } from 'playgama-consent/choice';
import { PlaygamaSource, StapePlatform, serveFrame } from 'playgama-consent/host';

serveFrame({
  gameOrigin: 'https://my-game.example',
  eligible: () => { /* your approved rule: true, false, or null when unknown */ },
  source: new PlaygamaSource({ clid: '<your public client ID>', gameId: 'my-game' }),
  platform: new StapePlatform({
    snippet: () => { /* Stape's own snippet for this container, unchanged */ },
    vendors: [/* IAB numbers */],
    playgama: new ChoicePlatform({ notice, language: 'en', lastsMs: { granted: 180 * DAY, refused: 180 * DAY } }),
  }),
});
```

- **`vendors`**: the companies on the IAB list that take part in your Playgama ads. Only Playgama can say who they are. `[]`
  means "I know that there are none". While you don't know, don't show an ad.
- **`notice`** must say, about Playgama: its full company name and privacy policy, each purpose, which data it reads and stores,
  for how long, to whom it passes it on and in which countries, and how to refuse, withdraw and complain. It must also say that
  Stape's window follows, and that Stape keeps a log of the answers. An empty line stops the page from starting.
- **`patienceMs` in the game** also covers the time that Stape's scripts take to load. Give it about 8000 for `confirm`.

What counts as a yes from Stape is in the [README](../README.md#with-stape).

## Before a real ad: all of these, or none

- [ ] The rule for who may see ads is approved, by age above all, and `eligible` follows it.
- [ ] The notice is complete and approved. The site's privacy page and legal notice name the publisher.
- [ ] Playgama accepts a separate consent, outside the consent string, for itself.
- [ ] You know the companies in `vendors` from Playgama, not from a guess.
- [ ] The Custom Loader has been accepted, and the settings above are checked on the published configuration.
- [ ] The host has its certificate, header and `ads.txt`, and Playgama's dashboard lists it as approved.
- [ ] The steps below passed, with no ad source connected.

## Check the real configuration first, without an ad

Build the ad page with a source that does nothing (`accepts: ['tcf']`, `prepare() {}`, `request: (on) => on.none()`), so that Playgama
can't be contacted. Open the game with the browser's developer tools on the Network tab.

1. Say yes in the game, then accept both windows. In the frame's console, `__tcfapi('getTCData', 2, console.log)` shows
   `cmpId: 506`, `gdprApplies: true`, `isServiceSpecific: true`, and a `tcString` in at least two parts, separated by a dot. `__stapeCmp.state()`
   shows `source: "user"`, `tcf: true`, `model: "blocking-consent"`. **If `__tcfapi` doesn't exist, stop**: Stape's documentation never
   mentions it by name, and no ad is possible without it.
2. `confirm` ended in `granted`.
3. In the cookie list, `stape_consent` and `euconsent-v2` carry the ad host's full name, without a dot in front. No other cookie has
   appeared, on any domain.
4. The Network tab shows the game, the ad host and Stape. **Anything else, stop.**
5. Say no in the game. Both cookies are gone, and a new yes asks both questions again.
6. Do it again and refuse in the first window: nothing from Stape in the Network tab.
7. Do it again and refuse in Stape's window, then with one purpose off, then with one vendor off: each time a no in the game.
8. With a VPN outside the EU, and with Global Privacy Control on: the question is asked in full, or there is no ad.
9. Say yes, open the game in a second tab, and say no there: the first tab gives no ad either.

## One real ad, by hand

Playgama documents no sandbox, and says that a staging site can show real ads. So this is a real request.

1. One person, one browser, one request per game. No script, no automated browser, no reload.
2. Connect `PlaygamaSource` on the staging host only. Say yes in the game and accept both windows.
3. Play to a break. **Watch the ad and close it with its own button. Never click on it.**
4. Note the time, the browser, whether an ad came, whether it could be closed, and whether the game went on. "No ad" is a
   result too: don't try again to force one.
5. Say no in the game and check that the cookies are gone.
6. Put the source that does nothing back.

If anything unexpected loads, or the ad covers the way out, close the tab and go back to step 6.
