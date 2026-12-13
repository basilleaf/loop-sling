# loop-sling — Implementation Plan

Goal: a Chrome extension that plays a **queue** of Sling TV on-demand videos in one tab, in order, and starts over at the top when it reaches the end. Looping a single video = a queue of 1.

Why an extension: Sling has no embeddable player, so a QueueTube-style page that plays the videos itself isn't possible. Everything happens in the real watch.sling.com tab, using the user's own login.

### Test URLs
| # | URL | Notes |
|---|-----|-------|
| 1 | https://watch.sling.com/1/program/e9afff487b7cd4e2b1ac2b3b3d30ee9e/watch | S1 E99 Gingerbread Village DISH scape, 60:00. Used for all findings below |
| 2 | https://watch.sling.com/1/program/5020ff40a797d8539ce5d78b73fa4fbd/watch | |
| 3 | https://watch.sling.com/1/program/7f622af96a4cdd4fb4a6db762465bc85/watch | |
| 4 | https://watch.sling.com/1/program/b67105909150dae2829e725feeb20009/watch | |

Only #1 has been inspected. Check #2–4 load and play the same way before relying on them.

---

## What we found on the real player (tested 2026-12-13 in the user's logged-in Chrome)

**Tooling:**
- **The Playwright MCP browser can't play Sling.** It has no Widevine DRM, so every video fails with "Looks like a loading issue! [8-702]". Test with the **Claude in Chrome** extension instead (`mcp__claude-in-chrome__*`). It runs in the user's real Chrome and is already connected.
- The Claude in Chrome JS tool times out after 45 s. Keep each wait shorter than that.

**The player:**
- Sling uses **Bitmovin** (`window.bitmovin.player` exists). The player *instance* isn't exposed on `window` or through React props, so there's no `player.seek()` to call.
- The `<video>` is in the main document (no iframe, no shadow DOM), with `id` starting `bitmovinplayer-video-`.
- **`video.currentTime` and `video.duration` are useless.** Each seek makes Sling reload the stream from the new position, so `currentTime` restarts near 0 and `duration` becomes the *time remaining*. Writing to `video.currentTime` directly gets undone: the player pauses, clears the stream, and reloads at its old position.
- **The real clock is the on-screen text:** `[data-testid="player-position-duration"]` → `"14:22 / 60:00"`. Parse that.
- Control `data-testid`s: `player-button-pause`, `player-button-jump10SecondsBackward`, `player-button-jump30SecondsForward`, `player-button-nextEpisode`, `player-button-removeFromWatchlist`, `player-button-exit`. The progress bar is `[data-testid="seekable"]` / `[data-testid="player-scrubber"]`.
- A **real** mouse click at the left edge of the progress bar seeks to 00:00 and keeps playing. A JS-dispatched click there was inconclusive: the test hit the scrubber handle, which was already near 0. Not tested yet.

**What happens at the end:**
- **When the episode ends, Sling auto-advances to the next episode.** The address changes in-page (no full reload) to a different program URL (E99 → `/1/program/01457975cba9d26184076fa48f8cb4e7/watch`, E100), and that episode starts playing.

**Loading a program URL:**
1. Every full page load first lands on **`/switch_user_profile`** ("Who's Watching?"). The user has one profile, "My Profile". Clicking it sends the tab back to the requested program URL.
2. Once back on the URL, **a finished episode starts from 00:00 and plays automatically, with sound.**

**Resume position:** an episode that was only part-watched resumes at its saved position (the first load resumed at about 13:36).

---

## Core idea
Don't try to seek. Let Sling play the episode. When it reaches its last 3 seconds, or Sling auto-advances away, **navigate to the next URL in the queue** (wrapping back to the first). Then auto-pick the profile if asked, and make sure it's playing. One "go to URL X and make it play" step covers both looping one video and playing a queue.

## Build (about 2–3 hours total)

Build all of it in one session, but **in this order, with a checkpoint**:
1. Background + content script + popup, tested with a **queue of 1** (URL #1). Confirm it loops twice in the user's real Chrome.
2. Then test a queue of 2–3 (URLs #1–#3). Confirm it advances in order and goes back to #1 after the last one.

### Files
```
extension/
  manifest.json
  background.js      # service worker: queue state, badge, URL guard, navigation
  content.js         # on watch.sling.com: profile picker, end detection, play watchdog
  popup.html / popup.js / popup.css
  icons/16.png 48.png 128.png
README.md            # load unpacked + usage
```

### manifest.json (MV3)
- `permissions`: `["storage", "tabs"]`
- `host_permissions`: `["https://watch.sling.com/*"]`
- `action.default_popup`: `popup.html`
- `background.service_worker`: `background.js`
- `content_scripts`: match `https://watch.sling.com/*`, `run_at: document_idle`, top frame only.

### Storage
- **Queue (kept between sessions):** `chrome.storage.local` → `queue: [url, ...]`
- **Playback (per run):** `chrome.storage.session` →
  ```js
  { playing: bool, tabId: number, index: 0, navigatedAt: 0 }
  ```
  Use storage, not plain service-worker variables: MV3 can stop the worker at any time.
- Normalize every URL to `https://watch.sling.com/1/program/<id>/watch`. Compare program IDs (`/program/([0-9a-f]+)/`), not whole strings.

### Popup
- **Queue list:** one row per URL (show the program ID, or the title if one was saved when it was added), with ✕ to remove each. Up/down reorder is a nice-to-have.
- **"Add to queue" button:** on a Sling program page, adds the current tab's program URL. Also save `document.title`, or ask the content script for `[data-testid=playback-record-title]`, as the label. Disable the button when the tab isn't a Sling program page. Don't add duplicates.
- **Paste box:** a textarea plus an "Add" button. One URL per line; drop lines that don't match `watch.sling.com/.../program/<id>/watch`.
- **Play / Stop buttons:**
  - Play uses the current tab if it's on watch.sling.com, otherwise opens a new tab. Set `{playing:true, tabId, index:0}` → `goTo()`.
  - If the current tab's program is already in the queue, Play starts from that item instead of the first.
- **Status line:** "Playing 2 of 4: <title>" or "Stopped". With a queue of 1, show "Looping: <title>".
- **Clear queue** button.

### background.js
1. **`goTo()`:** `chrome.tabs.update(tabId, {url: queue[index]})` and record `navigatedAt`. Skip it if a navigation happened less than 10 s ago (prevents loops of repeated navigations).
2. **`advance()`:** `index = (index + 1) % queue.length` → `goTo()`. With a queue of 1 this reloads the same URL, which is the loop.
3. **URL guard**, in `tabs.onUpdated` for `tabId` when `changeInfo.url` is set and `playing`:
   - URL is `/switch_user_profile` → do nothing (the content script handles it).
   - URL is a program/watch page whose ID ≠ `queue[index]` ID → this is Sling's auto-advance → `advance()`.
   - Any other page (home, browse) → the user left on purpose → `playing = false`.
4. **Messages from content.js / the popup:**
   - `get-state` → reply with the state
   - `reached-end` → `advance()`
   - `retry` → `goTo()` (same item)
   - `play` / `stop` / `queue-changed`
5. **Badge:** `"▶"` (green) while playing, empty when stopped.
6. **`tabs.onRemoved`** for `tabId` → `playing = false`.

### content.js (only acts when `playing && tabId` is this tab; ask with `get-state` on load)
Keep all selectors in one `SELECTORS` object at the top: Sling's DOM will change.
1. **Profile picker:** on `/switch_user_profile`, click the profile tile. Find it by the leaf element with the text "My Profile", falling back to the first profile tile. Sling then returns to the target URL by itself. If after 8 s the tab still isn't on the target, send `retry`.
2. **End detection:** every 1 s, parse `[data-testid=player-position-duration]` into `pos/dur` seconds. When `dur > 0 && dur - pos <= 3`, send `reached-end` once. This beats Sling's auto-advance, so the wrong episode never flashes on screen. Don't send it again for 15 s.
3. **Play watchdog:** on the target URL, if 15 s after load the `<video>` is missing or `paused`, click `[data-testid=player-button-pause]` (it switches between play and pause; check its state first) or call `video.play()`. If still not playing after 30 s, send `retry`. If an item fails twice, send `reached-end` to skip it.
4. **Resume-position fix (best effort):** if, right after loading, the position is more than 30 s in (the item was only part-watched before), try to restart it: dispatch pointer and mouse events on the far-left of `[data-testid=seekable]`. Real clicks there are confirmed to work; synthetic ones aren't tested yet. If it doesn't work, accept it: from the second pass on, every item starts at 00:00.
5. Answer `get-title` with `[data-testid=playback-record-title]` text (for "Add to queue").

### Done when
- [ ] Loads unpacked with no errors
- [ ] "Add to queue" on URL #1 adds it with its title; pasting #2–#4 adds them; duplicates and junk lines are ignored
- [ ] **Queue of 1:** Play → near the end (jump there with a real click on the right end of the progress bar) → the tab reloads #1 → profile picker gets auto-picked → plays from 00:00. Survives 2 loops.
- [ ] **Queue of 3:** plays #1 → #2 → #3 → #1, in order
- [ ] Stop → the badge clears, and Sling behaves normally (auto-advances to its own next episode)
- [ ] Going to the Sling home page while playing stops the queue
- [ ] The queue is still there after restarting Chrome

### How to test fast
Use Claude in Chrome on the user's real Chrome (NOT Playwright). Jump near the end with a real click on the right end of the progress bar. Writing `video.currentTime` doesn't work.

### Tip for the user (optional)
The profile picker has a "Don't Ask Again" option. Clicking it once removes the profile step from every reload. The user should decide that themselves. The extension should not change it.

---

## Out of scope / known risks
- **Live channels:** no end to detect. On-demand `/program/<id>/watch` only.
- **Sling DOM / `data-testid` changes:** keep the selectors few and in one place.
- **Ads:** none seen on DISH scapes. Other content might have server-inserted ads that affect the on-screen clock.
- **Not doing:** a QueueTube-style standalone web app (no embeddable player) and downloading or capturing video.
