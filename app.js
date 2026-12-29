import { searchSongs, homeShelves, streamUrl } from './api.js?v=1';

const $ = (id) => document.getElementById(id);
const audio = $('audio');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full/blocked */ } },
};

let liked = store.get('upze-liked', []);
let recent = store.get('upze-recent', []);
let queue = [], qIndex = -1, shuffle = false, repeat = 0; // 0 off, 1 all, 2 one
let failures = 0;
const isLiked = (id) => liked.some((t) => t.id === id);
const current = () => queue[qIndex] || null;

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------- views ---------- */
function show(view) {
  for (const v of ['home', 'search', 'liked']) $('view-' + v).hidden = v !== view;
  document.querySelectorAll('[data-view]').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === view));
  if (view === 'liked') renderLiked();
  $('main').scrollTop = 0;
}
document.querySelectorAll('[data-view]').forEach((b) =>
  b.addEventListener('click', () => show(b.dataset.view)));

const card = (t) => `<button class="card${current()?.id === t.id ? ' playing' : ''}" data-id="${t.id}">
  <img loading="lazy" src="${esc(t.artSmall || t.art)}" alt="">
  <div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}</div></button>`;
const row = (t) => `<div class="row${current()?.id === t.id ? ' playing' : ''}" data-id="${t.id}">
  <img loading="lazy" src="${esc(t.artSmall || t.art)}" alt="">
  <div class="meta"><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}</div></div>
  <span class="dur">${fmt(t.duration)}</span>
  <button class="heart${isLiked(t.id) ? ' on' : ''}" data-like="${t.id}" title="Like">${isLiked(t.id) ? '♥' : '♡'}</button></div>`;

// One delegated click handler per list: tap = play with that list as queue.
function bindList(el, getList) {
  el.addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    const list = getList();
    if (like) { toggleLike(list.find((t) => t.id === like.dataset.like)); return; }
    const item = e.target.closest('[data-id]');
    if (!item) return;
    const i = list.findIndex((t) => t.id === item.dataset.id);
    if (i >= 0) playFrom(list, i);
  });
}

let homeLists = [];
async function loadHome() {
  try {
    const shelves = await homeShelves();
    homeLists = shelves.map((s) => s.items);
    let html = '';
    if (recent.length) {
      homeLists.unshift(recent);
      html += `<h2>Recently played</h2><div class="shelf" data-shelf="0">${recent.map(card).join('')}</div>`;
      shelves.forEach((s, i) => {
        html += `<h2>${esc(s.title)}</h2><div class="shelf" data-shelf="${i + 1}">${s.items.map(card).join('')}</div>`;
      });
    } else {
      shelves.forEach((s, i) => {
        html += `<h2>${esc(s.title)}</h2><div class="shelf" data-shelf="${i}">${s.items.map(card).join('')}</div>`;
      });
    }
    $('home-body').innerHTML = html || '<p class="muted">No music loaded. Check your connection and refresh.</p>';
    document.querySelectorAll('[data-shelf]').forEach((el) =>
      bindList(el, () => homeLists[+el.dataset.shelf] || []));
  } catch {
    $('home-body').innerHTML = '<p class="muted">Could not load music. Check your connection and refresh.</p>';
  }
}

let searchResults = [], searchTimer, searchSeq = 0;
async function doSearch(q) {
  q = q.trim();
  if (!q) { $('search-body').innerHTML = '<p class="muted">Type to search songs.</p>'; return; }
  const seq = ++searchSeq;
  $('search-body').innerHTML = '<p class="muted">Searching…</p>';
  try {
    const results = await searchSongs(q);
    if (seq !== searchSeq) return;
    searchResults = results;
    $('search-body').innerHTML = results.length
      ? results.map(row).join('')
      : '<p class="muted">No songs found. Try another name.</p>';
  } catch {
    if (seq === searchSeq) $('search-body').innerHTML = '<p class="muted">Search failed. Check your connection.</p>';
  }
}
function queueSearch(q) { clearTimeout(searchTimer); searchTimer = setTimeout(() => doSearch(q), 350); }
$('search-input').addEventListener('input', (e) => queueSearch(e.target.value));
$('side-search').addEventListener('input', (e) => {
  show('search'); $('search-input').value = e.target.value; queueSearch(e.target.value);
});
bindList($('search-body'), () => searchResults);

function renderLiked() {
  $('liked-body').innerHTML = liked.length
    ? liked.map(row).join('')
    : '<p class="muted">No liked songs yet. Tap ♡ on any song.</p>';
}
bindList($('liked-body'), () => liked);

function toggleLike(t) {
  if (!t) return;
  liked = isLiked(t.id) ? liked.filter((x) => x.id !== t.id) : [t, ...liked];
  store.set('upze-liked', liked);
  syncLikeBtn();
  if (!$('view-liked').hidden) renderLiked();
  document.querySelectorAll(`[data-like="${t.id}"]`).forEach((b) => {
    b.classList.toggle('on', isLiked(t.id));
    b.textContent = isLiked(t.id) ? '♥' : '♡';
  });
}

/* ---------- player ---------- */
async function playFrom(list, i) {
  queue = list; qIndex = i; failures = 0;
  await playCurrent();
}
async function playCurrent() {
  const t = current();
  if (!t) return;
  $('now-title').textContent = t.title;
  $('now-artist').textContent = t.artist;
  const art = $('now-art');
  art.src = t.art || t.artSmall || ''; art.hidden = !art.src;
  $('like-btn').hidden = false; syncLikeBtn();
  document.title = t.title + ' · UpZe';
  markPlaying();
  try {
    audio.src = await streamUrl(t);
    await audio.play();
    failures = 0;
    recent = [t, ...recent.filter((x) => x.id !== t.id)].slice(0, 20);
    store.set('upze-recent', recent);
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist, album: t.album || 'UpZe',
        artwork: t.art ? [{ src: t.art, sizes: '500x500', type: 'image/jpeg' }] : [],
      });
    }
  } catch {
    if (++failures < 3 && queue.length > 1) { toast('Song unavailable, skipping…'); next(true); }
    else toast('Could not play this song.');
  }
}
function markPlaying() {
  const id = current()?.id;
  document.querySelectorAll('[data-id]').forEach((el) =>
    el.classList.toggle('playing', el.dataset.id === id));
}
function syncLikeBtn() {
  const t = current();
  $('like-btn').textContent = t && isLiked(t.id) ? '♥' : '♡';
  $('like-btn').classList.toggle('on', !!(t && isLiked(t.id)));
}
function next(auto = false) {
  if (!queue.length) return;
  if (auto && repeat === 2) { audio.currentTime = 0; audio.play(); return; }
  let i = shuffle && queue.length > 1
    ? (qIndex + 1 + Math.floor(Math.random() * (queue.length - 1))) % queue.length
    : qIndex + 1;
  if (i >= queue.length) {
    if (auto && repeat === 0) { audio.pause(); return; }
    i = 0;
  }
  qIndex = i; playCurrent();
}
function prev() {
  if (!queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  qIndex = (qIndex - 1 + queue.length) % queue.length;
  playCurrent();
}
$('play-btn').addEventListener('click', () => {
  if (!current()) { toast('Pick a song first.'); return; }
  audio.paused ? audio.play() : audio.pause();
});
$('next-btn').addEventListener('click', () => next());
$('prev-btn').addEventListener('click', prev);
$('like-btn').addEventListener('click', () => toggleLike(current()));
$('shuffle-btn').addEventListener('click', (e) => {
  shuffle = !shuffle; e.currentTarget.classList.toggle('on', shuffle);
  toast(shuffle ? 'Shuffle on' : 'Shuffle off');
});
$('repeat-btn').addEventListener('click', (e) => {
  repeat = (repeat + 1) % 3;
  e.currentTarget.classList.toggle('on', repeat === 1);
  e.currentTarget.classList.toggle('one', repeat === 2);
  e.currentTarget.textContent = repeat === 2 ? '↻¹' : '↻';
  toast(['Repeat off', 'Repeat all', 'Repeat one'][repeat]);
});
audio.addEventListener('play', () => { $('play-btn').textContent = '⏸'; });
audio.addEventListener('pause', () => { $('play-btn').textContent = '▶'; });
audio.addEventListener('ended', () => next(true));
audio.addEventListener('error', () => {
  if (current() && audio.src && ++failures < 3 && queue.length > 1) next(true);
});
audio.addEventListener('timeupdate', () => {
  if (audio.duration) $('seek').value = Math.round(audio.currentTime / audio.duration * 1000);
  $('t-cur').textContent = fmt(audio.currentTime);
});
audio.addEventListener('loadedmetadata', () => { $('t-dur').textContent = fmt(audio.duration); });
$('seek').addEventListener('input', (e) => {
  if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration;
});
$('volume').addEventListener('input', (e) => { audio.volume = e.target.value / 100; });
audio.volume = 0.9;
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => audio.play());
  navigator.mediaSession.setActionHandler('pause', () => audio.pause());
  navigator.mediaSession.setActionHandler('nexttrack', () => next());
  navigator.mediaSession.setActionHandler('previoustrack', prev);
}

/* ---------- theme ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = t === 'light' ? '#F5F5F7' : '#161617';
  store.set('upze-theme', t);
}
setTheme(store.get('upze-theme', 'dark'));
const flip = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
$('theme-btn').addEventListener('click', flip);
$('theme-btn-m').addEventListener('click', flip);

loadHome();
