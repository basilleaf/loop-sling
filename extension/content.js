// Sling's DOM will change. Fix selectors here.
const SELECTORS = {
  clock: '[data-testid="player-position-duration"]',
  playPause: '[data-testid="player-button-pause"]',
  seekBar: '[data-testid="seekable"]',
  upNext: '.playing-next',
  controls: '[data-testid="player-controls-container"]',
  screen: '.playerscreen',
  title: '[data-testid="playback-record-title"]',
  profileName: 'My Profile',
  profileTile: '[data-testid*="profile" i]',
};

let path = null;
let page = {};

const resetPage = () => {
  path = location.pathname;
  page = { since: Date.now(), playing: false, armed: false, endSentAt: 0, clickedAt: 0,
           retried: false, rewound: false, rewinds: 0, rewoundAt: 0, nudged: false };
};

const send = (type) => chrome.runtime.sendMessage({ type });

// Sling leaves its controls up after every reload, so hide them ourselves while the queue plays.
const HIDE_CLASS = 'loop-sling-idle';
const IDLE_MS = 3000;
let activeAt = 0;

const style = document.createElement('style');
style.textContent = `
  .${HIDE_CLASS} ${SELECTORS.controls} { opacity: 0 !important; pointer-events: none !important; }
  .${HIDE_CLASS} ${SELECTORS.screen}, .${HIDE_CLASS} ${SELECTORS.screen} video { cursor: none !important; }
`;
document.head.append(style);

const hideControls = (hide) => document.documentElement.classList.toggle(HIDE_CLASS, hide);

// Moving or clicking the mouse brings the controls back. Ignores our own scripted clicks.
for (const type of ['mousemove', 'mousedown', 'keydown']) {
  document.addEventListener(type, (e) => {
    if (!e.isTrusted) return;
    activeAt = Date.now();
    hideControls(false);
  }, true);
}

// "14:22 / 60:00" -> { pos: 862, dur: 3600 }
function readClock() {
  const text = document.querySelector(SELECTORS.clock)?.textContent ?? '';
  const [pos, dur] = text.split('/').map((t) =>
    /^\s*\d+(:\d\d)+\s*$/.test(t) ? t.trim().split(':').reduce((s, n) => s * 60 + Number(n), 0) : NaN);
  return Number.isFinite(pos) && dur > 0 ? { pos, dur } : null;
}

function pickProfile(age) {
  if (Date.now() - page.clickedAt > 4000) {
    const named = [...document.querySelectorAll('body *')].find(
      (el) => !el.children.length && el.textContent.trim() === SELECTORS.profileName);
    const tile = named ?? document.querySelector(SELECTORS.profileTile);
    if (tile) {
      tile.click();
      page.clickedAt = Date.now();
    }
  }
  if (age > 12000 && !page.retried) {
    page.retried = true;
    send('retry');
  }
}

// Best effort: a part-watched item resumes mid-way, so click the far left of the progress bar.
function rewind() {
  const bar = document.querySelector(SELECTORS.seekBar);
  if (!bar) return false;
  const box = bar.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, button: 0,
               clientX: box.left + 1, clientY: box.top + box.height / 2 };
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    const Event_ = type.startsWith('pointer') ? PointerEvent : MouseEvent;
    bar.dispatchEvent(new Event_(type, at));
  }
  return true;
}

function watch(age) {
  const video = document.querySelector('video[id^="bitmovinplayer-video-"]') ?? document.querySelector('video');
  const clock = readClock();

  if (!page.playing) {
    if (video && !video.paused && clock) {
      page.playing = true;
      send('playing-ok');
    } else if (age > 30000 && !page.retried) {
      page.retried = true;
      send('retry');
    } else if (age > 15000 && video?.paused) {
      // Try video.play() first, then the on-screen toggle.
      if (!page.nudged) video.play().catch(() => {});
      else document.querySelector(SELECTORS.playPause)?.click();
      page.nudged = !page.nudged;
    }
  }

  // Sling's "Playing Next" card shows about 20 s before the end; leave as soon as it does.
  const upNext = /playing next/i.test(document.querySelector(SELECTORS.upNext)?.innerText ?? '');
  if (!clock) return;
  const left = clock.dur - clock.pos;

  // A part-watched item (including one we left early) resumes mid-way. Restart it.
  if (!page.rewound && page.playing) {
    if (clock.pos <= 30) page.rewound = age > 5000;
    else if (page.rewinds >= 3 || age > 40000) page.rewound = true;
    else if (Date.now() - page.rewoundAt > 5000 && rewind()) {
      page.rewinds += 1;
      page.rewoundAt = Date.now();
    }
  }

  // Only count an "end" after seeing a non-end position, so a stale clock can't skip an item.
  if (!upNext && left > 30) page.armed = true;
  else if (page.armed && (upNext || left <= 5) && Date.now() - page.endSentAt > 15000) {
    page.endSentAt = Date.now();
    send('reached-end');
  }
}

async function tick() {
  if (location.pathname !== path) resetPage();
  const state = await send('get-state');
  if (!state?.mine) {
    hideControls(false);
    return resetPage();
  }
  const video = document.querySelector('video');
  hideControls(!!video && !video.paused && Date.now() - activeAt > IDLE_MS);
  const age = Date.now() - page.since;
  if (path.startsWith('/switch_user_profile')) pickProfile(age);
  else if (state.targetId && path.includes(`/program/${state.targetId}/`)) watch(age);
  else if (age > 12000 && !page.retried) {
    page.retried = true; // stranded on the wrong program
    send('retry');
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'get-title') reply(document.querySelector(SELECTORS.title)?.textContent.trim() ?? '');
});

resetPage();
const timer = setInterval(() => {
  // Throws once the extension is reloaded and this script is orphaned.
  tick().catch(() => clearInterval(timer));
}, 1000);
