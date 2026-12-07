# ShortsGuard

A Firefox / Waterfox extension (Manifest V3, plain JS, no build step) that spots gambling YouTube Shorts and skips them: slot and casino clips, case openings, and the disguised kind, where a comedy skit stops for "let me spin one thing on Packdraw" and moves on.

Everything runs locally. There are no servers, no analytics and no remote code. The only network requests go to `www.youtube.com`, the same site you're already on.

## Load it

### Firefox or Waterfox (temporary, removed when the browser restarts)
1. Go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `shortsguard/manifest.json`.
3. Click the ShortsGuard toolbar icon. If it says *needs access to youtube.com*, click **Grant access**. MV3 add-ons in Firefox can need this one-time approval for host permissions, and the add-on does nothing on YouTube without it.
4. Open `https://www.youtube.com/shorts` and scroll.

### Waterfox, Firefox Developer Edition or Nightly (permanent)
1. In `about:config`, set `xpinstall.signatures.required` to `false`.
2. Zip the *contents* of the folder (manifest.json at the root of the zip) and rename the zip to `shortsguard.xpi`.
3. Drag the .xpi onto the browser window, or use `about:addons` → gear → **Install Add-on From File**.

Release Firefox only installs signed add-ons permanently. For that, submit the zip to AMO as an *unlisted* (self-distributed) add-on, which signs it without publishing it.

### Chromium browsers (not the target, untested)
The manifest also has a `service_worker` key, so `chrome://extensions` → Developer mode → **Load unpacked** → pick the folder should work.

## Try it
- Turn on **Debug mode** in Options, then open the console on a Shorts page (F12 → Console). Each Short logs a `PASS`/`BLOCK` line with the layers that ran, every signal and the timings of each layer.
- A blocked Short is muted and skipped, and a toast shows `Blocked: <layer>: <what matched>`. **Undo / Allow** puts that video on the allowlist and goes back to it.
- The popup shows counts for today and all time, plus the last 20 blocks, each with **Allow this channel** and **Block this channel**.
- To test without searching for gambling content, add a word from a Short you can see to the *Terms* list in Options and scroll past that Short.

## How detection works

For each Short that becomes active, layers run cheapest first. Signals add up across layers, and the pipeline stops as soon as the verdict is *block*.

| # | Layer | Source | Cost | Strictness |
|---|-------|--------|------|-----------|
| 1 | Metadata | Title, channel name and handle, hashtags, "Includes paid promotion" label, all read from the page | under 1 ms | Low+ |
| 2 | Channel | Your blocklist plus the bundled starter list | under 1 ms | Low+ |
| 3 | Description | Description, creator tags and links, from `youtubei/v1/player` (ANDROID client, ~100 ms), with the watch page's `ytInitialPlayerResponse` as fallback | ~100 ms | Medium+ |
| 4 | Transcript | Caption track from the same player response (`captions.playerCaptionsTracklistRenderer`) → timedtext. Catches spoken plugs. | ~20–300 ms | High |

**Signals**
- **Strong** (block on their own): a gambling site name (`packdraw`, `bc.game`), a term (`casino`, `case opening`), a domain (`stake.com`, spoken "stake dot us"), or a blocklisted channel.
- **Ambiguous** (`stake`, `duel`, `dice`, `crash`, …): these block only when something else backs them up. That can be a non-ambiguous signal (an affiliate pattern like `use code` / `?ref=`, a paid-promotion label, a blocklisted channel), or a second distinct ambiguous word where one of the two is a site name ("one more spin on duel"). A steak recipe spelled "stake", a chess "duel" or a car "crash" passes.
- **Affiliate patterns and the paid-promotion label** are weak. They never block alone, because ordinary sponsor codes ("use code SAM at some VPN") are everywhere.

**Matching**
- Case-insensitive and whole-word. Accents and fullwidth letters are normalized, and plurals are allowed (`casino` matches "casinos").
- Dots, dashes and spaces inside a name are interchangeable (`bc.game` = "bc game" = "bcgame").
- Handles and hashtags have no word boundaries, so they're matched by substring (`#packdrawwins`, `@roobetclips`). That applies only to non-ambiguous entries of 5+ letters.

**Caching and auto-block**
- Verdicts are cached per video ID in `browser.storage.local`. Changing rules, blocklist, allowlist or strictness invalidates the whole cache.
- A pass that skipped a layer because a fetch failed is *not* cached, so it gets another try next time.
- When 3 different videos from one channel are flagged by the metadata, description or transcript layers, that channel is added to the blocklist (marked `auto` in Options).

**Failure handling**
- Each background fetch is aborted after 1.5 s. If a layer fails or times out, it's skipped and the Short is judged on the layers that did run. A failure never blocks a Short, and the feed never waits on it.
- The Shorts player reuses one `<video>` element, so ShortsGuard restores your mute state as soon as the next Short clears the cheap layers.

## Adding keywords
Options → **Rules** has one textarea per list: sites, terms, ambiguous terms, affiliate patterns (JavaScript regular expressions), domain endings and starter channels. Click **Save rules**. The defaults live in `rules.json`. **Reset to defaults** reloads it, and **Export/Import** moves your edited set around.

- A new gambling site goes under *Sites*. If its name is also an everyday word, add it to *Ambiguous* as well.
- Spoken variants are worth adding when speech-to-text splits a name ("pack draw").

The channel blocklist has its own editor, plus JSON import/export in the format `{"format":"shortsguard-blocklist","channels":[{"handle":"@x"}]}`. A bare array of handles also imports.

## Files
```
manifest.json            MV3; Firefox loads background.scripts, Chromium the service_worker
rules.json               default keyword config
src/detect.js            pure detection logic (no DOM), unit-tested
src/ytparse.js           pure parsers for player responses and caption formats, unit-tested
src/selectors.js         every YouTube DOM selector, in one place
src/adapters/youtube.js  platform adapter (active Short, metadata, mute, next/prev, change events)
src/content.js           platform-agnostic pipeline, cache, skip and toast
src/background.js        storage, stats, cache, auto-block, fetches with timeouts
popup/  options/  icons/
test/                    node:test suites + fixtures
```

**When YouTube changes its markup**, fix `src/selectors.js`. Each entry is a fallback list, tried in order.

**Adding another platform** (TikTok, Reels): write an adapter with the same interface as `adapters/youtube.js` (documented at the top of that file), push it onto `SG_ADAPTERS`, and add the site to the manifest. `content.js` picks the adapter whose `matches(location)` is true.

## Tests
```
node --test test/
```
Node 18+ is required, with no dependencies. The fixtures cover:
- a direct slots video
- a skit with a Packdraw plug only in the transcript
- an affiliate code only in the description
- "stake" meaning steak, a chess "duel" and a car "crash" (all must pass)
- an ordinary sponsor code with a paid-promotion label (must pass)
- a blocklisted channel and a starter-list channel
- domain, word-boundary, spoken-domain and Unicode edge cases

## Known limitations
- **Purely visual gambling is not detected.** A slot reel or case opening with no text, no description and no speech gives no signal.
- **Shorts without captions** skip the transcript layer. Plugs spoken over music, or in a language the keyword list doesn't cover, get missed.
- **Latency**: the metadata layers decide instantly. The description and transcript layers usually take 0.1–0.5 s, during which the Short plays (with sound) before the skip.
- **Unofficial YouTube endpoints**: the player API (ANDROID client) and timedtext could change, and YouTube can rate-limit them (HTTP 429) if you scroll very fast. Either failure just turns that layer off for the Short. If the player API starts failing, bump `ANDROID_CLIENT.clientVersion` in `src/background.js`.
- **The starter channel list** holds guesses at the brands' own handles (`@stake`, `@packdraw`, …). Check them and edit them in Options.
- `"use code"` is an affiliate pattern (weak), not a term. As a term it would block every sponsored Short.
- **Desktop only**: `www.youtube.com/shorts/*` is supported, `m.youtube.com` is not.
