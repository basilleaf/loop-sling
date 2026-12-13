# loop-sling

A Chrome extension that plays a queue of Sling TV on-demand videos in one tab, in order, then starts over. A queue of one loops that video.

## Before you start
You need your own paid Sling TV account, already logged in at [watch.sling.com](https://watch.sling.com) in Chrome, with access to the videos you queue. The extension does not log in for you or get around Sling's access limits.

## Install
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `extension/` folder.
3. Refresh any open Sling tabs.

## Use
1. Open a Sling video, click the loop-sling icon, then **Add to queue** (or paste URLs and click **Add**).
2. Click **Play**. The icon shows **▶** while the queue is running.
3. Click **Stop** to end it. Leaving the video page or closing the tab also stops it.

## Good to know
- Each video is cut about 20 seconds short, when Sling's "Playing Next" card appears.
- Player controls hide after 3 seconds without mouse movement.
- For full screen, use Chrome's own (⌃⌘F on Mac). The in-page button's full screen is lost at each restart.
- On-demand videos only, not live channels.
- If Sling changes its page and something breaks, check `SELECTORS` in `extension/content.js`.
