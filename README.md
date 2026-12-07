# ShortsGuard

A Firefox / Waterfox extension that detects gambling YouTube Shorts and skips them automatically. It catches slot and casino clips, case openings, and disguised promos, where a comedy skit stops for "let me spin one thing on Packdraw" and moves on.

When it blocks a Short, it mutes it, skips to the next one, and shows the reason with an **Undo** button. Everything runs locally: no servers, no tracking.

> Status: early release. The detection logic is unit-tested, but it hasn't been widely tested in the browser yet. Bug reports are welcome.

## Install

1. Download or clone this repo.
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `manifest.json`.
3. Click the toolbar icon. If it asks for youtube.com access, click **Grant access**.

A temporary add-on is removed when the browser restarts. For a permanent install in Waterfox or Firefox Developer Edition/Nightly:
1. Set `xpinstall.signatures.required` to `false` in `about:config`.
2. Zip the folder's contents and rename the zip to `.xpi`.
3. Install it from `about:addons`.

## How it works

Each Short is checked in four steps, cheapest first. Checking stops at the first match.

1. **Metadata**: title, channel, hashtags and the "paid promotion" label.
2. **Channel**: your blocklist plus a starter list. A channel is added automatically after 3 of its videos get flagged.
3. **Description**: the description, tags and links (gambling domains, affiliate codes).
4. **Transcript**: the captions, which catch plugs that are only spoken.

Words that have everyday meanings (*stake*, *duel*, *dice*, *crash*) only count when another signal backs them up. So a steak recipe or a chess duel isn't blocked.

The **strictness** setting picks how many steps run: Low runs steps 1–2, Medium adds 3, High adds 4. Results are cached per video. If a lookup fails or takes longer than 1.5 s, that step is skipped and the Short plays normally.

## Customize

- **Options page:** edit the keyword lists (sites, terms, ambiguous terms, affiliate patterns), manage the channel blocklist with JSON import/export, set strictness, and turn on debug mode, which logs each verdict to the console.
- **Popup:** an on/off switch, block counts, and the last 20 blocked Shorts, each with **Allow this channel** and **Block this channel** buttons.
- **Default keywords:** in [`rules.json`](rules.json).

## Limitations

- Purely visual gambling with no text, description or speech can't be detected.
- Shorts without captions skip the transcript step.
- It relies on unofficial YouTube endpoints and page markup, which can change. DOM selectors live in [`src/selectors.js`](src/selectors.js) so they're easy to update.
- Only desktop `www.youtube.com` is supported.

## Development

No build step. Run the tests with Node 18+:

```
node --test test/
```

Detection logic lives in [`src/detect.js`](src/detect.js), which has no DOM dependencies. Platform-specific code is isolated in [`src/adapters/`](src/adapters/), so support for other platforms could be added later.

## License

[MIT](LICENSE)
