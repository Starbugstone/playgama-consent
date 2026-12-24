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
- **If the host was reserved with a stricter header**, such as `default-src 'none'`, the page needs more: its own script and styles, and the
  address of Stape's loader. Add an address only when a check shows that it is needed, and none of Playgama's before the last step.
  Keep `frame-ancestors`. Send plain `http` on to `https`, and `Referrer-Policy: origin`: with `no-referrer`, Playgama may not be able to tell
  which registered host asks.
- **`ads.txt` at its root**, with the line that Playgama's dashboard gives, and a `subdomain=` line for the host in the
  `ads.txt` of the root domain.
- **Registered in Playgama's dashboard.** Playgama asks for each subdomain that requests ads. Whether it goes by the frame's
  host or the game's is not documented, so register both.

## Settings in Stape

| Setting | Value | Why |
| --- | --- | --- |
| Consent scope | **This subdomain only** | With "All subdomains" one answer counts for every site of the domain, and a no in the game can't remove it. The package then refuses every new yes |
| Consent cookie name | `stape_consent`, the default | The package reads the player's decision there, and checks that it is gone after a withdrawal. Under another name no yes counts |
| IAB TCF | on | |
| Regulation and model | GDPR and blocking consent, in every region where ads are wanted | Stape treats visitors outside the configured regions as having agreed, without asking. The package doesn't: they get no ad |
| Hide the banner from bots | off, and the default for bots "Denied" | A real player taken for a bot would see no window |
| Purpose 1 | asked, not left out | |
| Publisher restrictions, own texts for the purposes | none | |
| Purposes and vendors offered | only those that the ads need | The player must accept everything that is offered. Each one that isn't needed costs yeses, and offers something untrue |
| The banner's buttons | refuse and accept with the same size, colour and place | Stape's default makes "accept" stand out, and doesn't check this |
| Floating settings icon | off | It would lie over the ad, which Playgama's terms forbid. The player changes their mind in the game. Stape's script therefore logs "no consent-withdrawal control found": that is expected |
| Delete cookies on withdrawal | off | Not needed: the package clears the host itself. It also runs on every page load, and deletes cookies and stored data that the cookie inventory lists under a refused category. If it has to stay on, keep every `playgama-consent` name out of the inventory |
| Regional consent cookies | "Clean up" | An answer given under another region's rules is then asked again |
| Google Consent Mode | off. With TCF on, the dashboard may keep it on: then leave it | It only passes signals to Google tags, and there are none here. Step 4 below shows whether that is true |
| Push dataLayer event | off, though it is on by default | It only feeds tags in the page's own list, and there are none here |
| Google partners, GPP, Microsoft and Shopify signals, in-page blocking | off | Nothing here uses them |
| Categories | none for Playgama, none that is always on besides "necessary" | A category that is always on is not a consent |
| Enhanced ad blocker protection, Cookie Keeper, Same Origin, loading from Google as a fallback | off | See below |
| Address of the loader | Stape's own domain, if the platform works from it | A blocker can recognise it, and its server can't set cookies for your domain. Its script still can, as any script on the page |
| The snippet's `noscript` part | leave it out | |
| Tags in both Tag Manager containers | none | The Custom Loader loads the web container too: no analytics, no pixels |

**Ad blockers.** Stape's platform needs its Custom Loader, and Stape describes that loader as a way to lessen the effect of ad
blockers. Whoever runs the site has to decide whether that is acceptable. A player whose blocker stops it gets no window and no ad.
The package doesn't try to load it another way. If the platform turns out to work
only through a subdomain of your own, which hides who it is, decide again.

**Quota.** Each load of the platform is at least one request. The package loads it on the ad host only, after a yes about Playgama: once
for the question and once for each break that asks for an ad. With 10,000 requests a month for all games together, that is at most
about 300 a day, and probably fewer: the loader's own requests count too, so [measure it](#measure-the-quota) before you open the game to players. **Above the limit, Stape switches the container off, and it stays off the next month too**, until someone pays. Leave
automatic upgrades off. ([Stape's answer on this](https://stape.io/helpdesk/knowledgebase/will-requests-be-renewed-in-the-next-billing-period-if-exceed-the-free-plan-limit).)

**When Stape is off, or doesn't load,** the game goes on without ads. The first break waits in vain behind an empty frame, usually for `patienceMs` or ten seconds, whichever is shorter. It can take some seconds
more: those ten begin when Stape is loaded, after your `eligible` rule, and a `when` that resolves meanwhile starts `patienceMs` again. The
next ten minutes of breaks don't wait at all, then one tries again. A player who says yes still gets the window about Playgama, then
the same wait, and no ad. So watch the count, and don't open this
to all players on the free plan.

**Several games.** The free plan has one platform per container. Its scope setting "This subdomain only" is described as a separate choice on each
subdomain of the configured domain, so one configuration for the root domain is meant to serve all the ad hosts, each with its own answers. Nothing in Stape's
terms forbids it. They leave it to you that one text, one list of companies and one set of purposes is true for every game. If a
game differs in any of them, for example because it is for children, it can't share the configuration.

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
  Stape's window follows, that Stape logs answers for three years with the country and the page's domain, and that a later no in the game
  removes the number needed to find that entry again. An empty line stops the page from starting.
- **`patienceMs` in the game** is one limit for every silence, and Stape's scripts load again for each question and each break. Set it to about
  8000. The package's own limit for Stape is ten seconds. At a break, call `request` early and pass `when`, so that Stape and the SDK are ready before the ad is asked for.
- **When `vendors` or the companies in Stape's window change**, raise the game's `notice` number too. Nothing else asks again: a player with an older
  yes gets no ad when a company was added, and keeps seeing ads on the old answer when one was removed.
- **Call `confirm` only when the player has pressed something.** Someone whose blocker stops Stape would otherwise be asked about Playgama
  on every visit.

What counts as a yes from Stape is in the [README](../README.md#with-stape).

## What is known about Playgama

From public pages, read on 24 December 2026. None of it was asked of Playgama.

| Question | Answer | Source |
| --- | --- | --- |
| Playgama's IAB number | none | [Prebid's page](https://docs.prebid.org/dev-docs/bidders/playgama.html): "Playgama has no IAB GVL ID yet." The IAB list, version 190, agrees |
| Who shows ads on Starter | "Playgama DSP, Playgama's own advertising platform" | [Playgama's blog, 11 December 2026](https://playgama.com/blog/main/playgama-opens-its-ad-network-to-any-game-site-and-lets-owners-manage-it-from-their-ai-assistant/) |
| Other companies on Starter | none named. Partners in Prebid and Google come with full partnership, but the data agreement allows "demand partners, bidders" at any time | the same page, and the [data agreement](https://playgama.com/publisher-dpa), annex 1 |
| Purposes of the SDK | in Playgama's own words, no IAB numbers: ad requests and auctions, choosing ads from limited and technical data, **advertising profiles and personalised ads, passing data to demand partners and bidders**, measuring and reporting, **improving its services and models** (this one on legitimate interest). "As applicable": which of them hold on Starter isn't said, but Starter "serves non-personalized ads" | data agreement, annex 1, and the [FAQ](https://wiki.playgama.com/playgama-ad) |
| Purposes by IAB number | only for the `_pgid` cookie of its Prebid adapter, 90 days: 1, 2, 3, 4 and 7 | [Prebid's disclosure](https://github.com/prebid/Prebid.js/blob/master/metadata/disclosures/modules/playgamaBidAdapterDisclosure.json) |
| How long data is kept | "only for as long as necessary", no period | data agreement, annex 1 |
| Test ads for the SDK | none documented | |
| Test ads for Prebid | publisher `playgama-test`, units `banner-300x250` and `video-outstream`: "answered by Playgama's own house creative, never by demand partners; nothing is billed" | [Prebid.js](https://github.com/prebid/Prebid.js/blob/master/modules/playgamaBidAdapter.md) |
| Age | interest-based ads to children are prohibited where the law restricts them; 15 working days' notice before a site becomes child-directed | [terms](https://playgama.com/publisher-terms), 5.6 and 10.2 |

**So there is no vendor that can honestly be entered in Stape today.** Stape's dashboard doesn't publish a TCF configuration without vendors and purposes. Don't pick a company to
get past that: the window would name somebody who has nothing to do with the ads. Only Playgama can settle it: which IAB vendors take part on
Starter, or, if none do, which signal its SDK then expects.

[playgama-notice.js](playgama-notice.js) is a draft of the notice in English and French for several games of one publisher. Its unknown facts are empty, so
the page doesn't start with it.

## Before a real ad: all of these, or none

- [ ] The rule for who may see ads is approved, by age above all, and `eligible` follows it. For the test it lets only the owner through.
- [ ] It is decided in writing, for this game, whether it is directed at children. If it is, Playgama wants to know 15 working days
  before the first request. If nobody has decided, no ad.
- [ ] The notice is complete and approved. The site's privacy page and legal notice name the publisher.
- [ ] Playgama accepts a separate consent, outside the consent string, for itself.
- [ ] You know the companies in `vendors` from Playgama, not from a guess.
- [ ] The Custom Loader has been accepted, and the settings above are checked on the published configuration.
- [ ] The host has its certificate, header and `ads.txt`, and Playgama's dashboard lists it as approved.
- [ ] In Playgama's dashboard, consent comes from your own platform, and automatic interstitials, sticky banners and banner refresh are off.
- [ ] Playgama has been asked for its test environment, which its policy names. If there is one, use it instead of a real ad.
- [ ] Nobody but the owner can open the staging game.
- [ ] The steps below passed, with no ad source connected.

## Check the real configuration first, without an ad

Build the ad page with a source that does nothing (`accepts: ['tcf']`, `prepare() {}`, `request: (on) => on.none()`), so that Playgama
can't be contacted. Open the game with the browser's developer tools on the Network tab.

1. Turn on "Preserve log" in the console: the frame closes as soon as the last answer is in. Say yes in the game and accept the window
   about Playgama. When Stape's window is up, **before you answer it**, choose the frame in the console's list and enter:

   ```js
   __tcfapi('addEventListener', 2, (d) => console.log('tcf', JSON.stringify(d)));
   __stapeCmp.on('change', (d) => console.log('stape', JSON.stringify(d), document.cookie));
   ```

   **If `__tcfapi` doesn't exist, stop**: no ad is possible without it. Stape's terms promise signals "as described in IAB Europe's
   specifications", but no page names it.
2. Accept Stape's window. The last `tcf` line has `cmpId: 506`, `gdprApplies: true`, `isServiceSpecific: true`, `eventStatus: "useractioncomplete"`
   and a `tcString` of at least two parts with a dot between them. The `stape` line has `source: "user"`, `decision: "granted"`, `tcf: true`,
   `model: "blocking-consent"` and no `tcfNarrowed`. `confirm` ends in `granted`. If not, keep these lines: they show why.
3. In the cookie list, `stape_consent` and `euconsent-v2` have the ad host's full name as their domain without a dot in front, path `/`,
   `Secure` and `SameSite=Lax`, and `euconsent-v2` holds exactly the `tcString`. `stape_cmp_audit_pending` may be there until Stape's
   log has the answer. No other cookie has appeared, on any domain. Look in Stape's consent log for the answer: the frame closes so soon that it may not arrive.
4. The Network tab shows the game, the ad host and Stape. **Anything else, stop.**
5. Say no in the game. Both cookies are gone, and a new yes asks both questions again.
6. Do it again and refuse in the first window: nothing from Stape in the Network tab.
7. Do it again and refuse in Stape's window, then with one purpose off, then with one vendor off: each time a no in the game.
8. Say yes everywhere, load the game again, and block Stape's address in the Network tab: the first break waits as long as described
   [above](#settings-in-stape), and gives no ad. The next one goes straight on.
9. With a VPN outside the EU, and with Global Privacy Control on: the question is asked in full, or there is no ad.
10. Withdraw in another tab, without loading the first one again. Use a source that shows a plain box as its ad. With the box up in the first
    tab, once say no in the game in a second tab, and once enter `__stapeCmp.reset()` in the console of the ad
    host's frame in a second tab, with the box up there too. Each time the box goes within seconds. Stape itself doesn't tell tabs that are already open, so the package looks at its two cookies all the time.
    Then once more with only the first tab open, deleting `stape_consent` and `euconsent-v2` of the ad host by hand in the cookie list. The
    tab where you entered `reset()` has a no in the game afterwards, and a new yes asks both questions again.

Do all of this for one game, and steps 1, 3 and 5 for the others: their hosts share one configuration, which may not cover them all.

### Measure the quota

Only with the published configuration, and still with the source that does nothing. Nobody else may use the hosts meanwhile. The
dashboard may count with a delay, so note the number only once it has stopped changing.

1. Note the number, wait an hour without opening anything, and note it again. If it has moved, something else uses the container.
2. Say yes everywhere, once. The difference is the price of a question, Stape's log of the answer included.
3. Play to one break. The difference is the price of a break. It costs the same without an ad. A break that the
   player leaves early can cost something too, as soon as Stape has begun to load: measure one of those as well.
4. Do steps 2 and 3 five times each, to see whether the price is always the same. A refusal in Stape's window has a price of its own; one in the first window should cost nothing.

Then for a month: questions × their price + breaks × theirs, for all games together, has to stay well below 10,000. Keep a wide margin: the loader's
address is public, so other people's requests count too.

## One real ad, by hand

Playgama says that a staging site can show real ads, so this is a real request. Its policy says never to click your own ads, and to use "the
test environment provided by Playgama" for tests. For the SDK, no public page says what that is or how to reach
it.

1. One person, one browser, one request per game. No script, no automated browser, no reload.
2. Connect `PlaygamaSource` on the staging host only. Say yes in the game and accept both windows.
3. Play to a break. **Watch the ad and close it with its own button. Never click on it.**
4. Note the time, the browser, whether an ad came, whether it could be closed, and whether the game went on. "No ad" is a
   result too: don't try again to force one.
5. Say no in the game and check that the cookies are gone.
6. Put the source that does nothing back.

If anything unexpected loads, or the ad covers the way out, close the tab and go back to step 6.
