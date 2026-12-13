# loop-sling

Chrome MV3 extension in `extension/`, no build step. See `README.md` for use. `PLAN.md` is the original plan; where it disagrees with this file or the code, it is out of date.

## When it breaks
Sling changing its page is the likeliest cause. Check `SELECTORS` at the top of `extension/content.js` first.

After a change: bump `version` in `manifest.json`. The user then clicks ⟳ on `chrome://extensions` and refreshes the Sling tab.

## Testing
- Use Claude in Chrome (the user's real Chrome). Playwright cannot play Sling (no Widevine).
- Claude cannot open the extension popup, so a full loop needs the user. Page logic can be tried by running it in a test tab with `chrome.runtime` faked.
- There is no test suite in the repo.

## Facts about the Sling player (observed 2026-12-13)
- Do not use `video.currentTime` or `duration`: each seek reloads the stream. The on-screen clock text is the real position.
- The "Playing Next" card appears about 20 s before the end. Sling switches episodes at the end.
- Loading a program URL goes through `/switch_user_profile` (unless "Don't ask again" is set), then briefly `/dashboard/home`. The URL guard must not stop on that.
- After a reload the player controls can stay up and ignore clicks, so the extension hides them.
- A JS-dispatched click on the progress bar does seek.

## Open question
The user can only seek to about 8:52 on the slider, also with the queue stopped. Not yet tried with the extension switched off. Seeking further worked in Claude's test tab.
