const NAV_GAP_MS = 10000;
const LEAVE_GRACE_MS = 3000;
const IDLE = { playing: false, tabId: null, index: 0, navigatedAt: 0, fails: 0 };

const programId = (url) =>
  /^https:\/\/watch\.sling\.com\/(?:.*\/)?program\/([0-9a-f]+)\/watch/.exec(url || '')?.[1] ?? null;

const getState = async () => ({ ...IDLE, ...(await chrome.storage.session.get('state')).state });
const getQueue = async () => (await chrome.storage.local.get('queue')).queue ?? [];

async function setState(state) {
  await chrome.storage.session.set({ state });
  await chrome.action.setBadgeBackgroundColor({ color: '#1a7f37' });
  await chrome.action.setBadgeText({ text: state.playing ? '▶' : '' });
}

const stop = async () => setState({ ...IDLE });

// Go to queue[index]. Returns without changing anything if we navigated very recently.
async function goTo(state, index, fails = 0) {
  const queue = await getQueue();
  if (!state.playing || !queue.length) return stop();
  if (Date.now() - state.navigatedAt < NAV_GAP_MS) return;
  const next = { ...state, index: index % queue.length, fails, navigatedAt: Date.now() };
  await setState(next);
  try {
    await chrome.tabs.update(next.tabId, { url: queue[next.index] });
  } catch {
    await stop(); // tab is gone
  }
}

const advance = (state) => goTo(state, state.index + 1);

const handlers = {
  async 'get-state'(msg, sender) {
    const state = await getState();
    const queue = await getQueue();
    return {
      ...state,
      length: queue.length,
      targetId: programId(queue[state.index]),
      mine: state.playing && sender.tab?.id === state.tabId,
    };
  },

  async play({ tabId, url }) {
    const queue = await getQueue();
    if (!queue.length) return;
    const found = queue.findIndex((u) => programId(u) === programId(url));
    if (!url?.startsWith('https://watch.sling.com/')) {
      tabId = (await chrome.tabs.create({})).id;
    }
    await goTo({ ...IDLE, playing: true, tabId }, Math.max(found, 0));
  },

  stop,

  // Keep the index pointing at the item that is playing after the queue is edited.
  async 'queue-changed'({ currentUrl }) {
    const state = await getState();
    const queue = await getQueue();
    if (!state.playing) return;
    if (!queue.length) return stop();
    const found = queue.indexOf(currentUrl);
    // If the playing item was removed, step back so the next advance lands on its successor.
    const index = found >= 0 ? found : (state.index - 1 + queue.length) % queue.length;
    await setState({ ...state, index });
  },

  async 'reached-end'(msg, sender) {
    const state = await getState();
    if (sender.tab?.id === state.tabId) await advance(state);
  },

  // Reload the same item; after one failed reload, skip it.
  async retry(msg, sender) {
    const state = await getState();
    if (sender.tab?.id !== state.tabId) return;
    if (state.fails >= 1) await advance(state);
    else await goTo(state, state.index, state.fails + 1);
  },

  async 'playing-ok'(msg, sender) {
    const state = await getState();
    if (sender.tab?.id === state.tabId && state.fails) await setState({ ...state, fails: 0 });
  },
};

// Run one handler at a time so two events can't both advance the queue.
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn).catch((e) => (console.error(e), undefined)));

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = handlers[msg.type];
  if (!handler) return false;
  serial(() => handler(msg, sender)).then(reply);
  return true;
});

const isPicker = (url) => (url || '').startsWith('https://watch.sling.com/switch_user_profile');

// Sling passes through /dashboard/home while loading a program, so only stop if the tab stays away.
const stopIfStillAway = (tabId) => setTimeout(() => serial(async () => {
  const state = await getState();
  if (!state.playing || tabId !== state.tabId) return;
  const { url } = await chrome.tabs.get(tabId);
  if (!programId(url) && !isPicker(url)) await stop();
}), LEAVE_GRACE_MS);

// URL guard
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url) return;
  serial(async () => {
    const state = await getState();
    if (!state.playing || tabId !== state.tabId) return;
    if (isPicker(changeInfo.url)) return;
    const id = programId(changeInfo.url);
    if (!id) return void stopIfStillAway(tabId);
    const queue = await getQueue();
    if (id !== programId(queue[state.index])) await advance(state); // Sling auto-advanced
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    if ((await getState()).tabId === tabId) await stop();
  });
});
