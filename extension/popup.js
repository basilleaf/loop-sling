const $ = (id) => document.getElementById(id);

// Accepts a watch.sling.com program URL and returns its normalized form, or null.
const normalize = (text) => {
  const m = /^(?:https?:\/\/)?watch\.sling\.com\/(?:.*\/)?program\/([0-9a-f]+)\/watch/.exec(text.trim());
  return m ? `https://watch.sling.com/1/program/${m[1]}/watch` : null;
};
const idOf = (url) => /\/program\/([0-9a-f]+)\//.exec(url)[1];

const load = async () => ({ queue: [], titles: {}, ...(await chrome.storage.local.get(['queue', 'titles'])) });
const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
const send = (msg) => chrome.runtime.sendMessage(msg);

async function edit(change) {
  const { queue, titles } = await load();
  const state = await send({ type: 'get-state' });
  // Wrap each entry so the playing one can be told apart from its duplicates.
  const items = queue.map((url) => ({ url }));
  const current = items[state.index];
  const next = change(items, titles);
  await chrome.storage.local.set({ queue: next.map((item) => item.url), titles });
  await send({ type: 'queue-changed', index: next.indexOf(current) });
  await render();
}

const add = (urls, title) => edit((queue, titles) => {
  for (const url of urls) {
    if (title) titles[idOf(url)] = title;
    queue.push({ url });
  }
  return queue;
});

const move = (from, to) => edit((queue) => {
  if (to >= 0 && to < queue.length) queue.splice(to, 0, ...queue.splice(from, 1));
  return queue;
});

function button(label, title, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

async function render() {
  const { queue, titles } = await load();
  const state = await send({ type: 'get-state' });
  const name = (url) => titles[idOf(url)] || idOf(url);

  $('queue').replaceChildren(...queue.map((url, i) => {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = label.title = name(url);
    if (state.playing && i === state.index) li.className = 'current';
    li.append(label,
      button('↑', 'Move up', () => move(i, i - 1)),
      button('↓', 'Move down', () => move(i, i + 1)),
      button('✕', 'Remove', () => edit((q) => q.filter((_, j) => j !== i))));
    return li;
  }));

  const current = state.playing && queue[state.index];
  $('status').textContent = !current ? 'Stopped'
    : queue.length === 1 ? `Looping: ${name(current)}`
    : `Playing ${state.index + 1} of ${queue.length}: ${name(current)}`;
  $('play').disabled = !queue.length;

  const tabUrl = normalize((await activeTab())?.url ?? '');
  $('add-current').disabled = !tabUrl;
}

$('add-current').addEventListener('click', async () => {
  const tab = await activeTab();
  const url = normalize(tab.url ?? '');
  if (!url) return;
  const title = await chrome.tabs.sendMessage(tab.id, { type: 'get-title' }).catch(() => '');
  await add([url], title || tab.title);
});

$('add-pasted').addEventListener('click', async () => {
  const urls = $('paste').value.split('\n').map(normalize).filter(Boolean);
  $('paste').value = '';
  await add(urls);
});

$('clear').addEventListener('click', () => edit(() => []));

$('play').addEventListener('click', async () => {
  const tab = await activeTab();
  await send({ type: 'play', tabId: tab.id, url: tab.url });
  await render();
});

$('stop').addEventListener('click', async () => {
  await send({ type: 'stop' });
  await render();
});

chrome.storage.onChanged.addListener(render);
render();
