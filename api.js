// Slim data layer: JioSaavn via public CORS mirrors (proven in UpZe Web 2).
// Track shape: {id,title,artist,album,duration,art,artSmall,urls:[{q,url}]}
const MIRRORS = ['https://saavnx.vercel.app/api', 'https://saavn.sumit.co/api',
  'https://jiosaavn-api-privatecvc2.vercel.app'];
const cache = new Map();
const dec = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

async function saavn(path) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.v;
  let err;
  for (const base of MIRRORS) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 12000);
      const r = await fetch(base + path, { headers: { Accept: 'application/json' }, signal: ctl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      const v = d.data ?? d;
      cache.set(path, { at: Date.now(), v });
      return v;
    } catch (e) { err = e; }
  }
  throw err || new Error('Music service unavailable');
}

function img(image, want) {
  if (!Array.isArray(image)) return image || '';
  const sorted = [...image].sort((a, b) => parseInt(a.quality) - parseInt(b.quality));
  const pick = sorted.find((i) => parseInt(i.quality) >= want) || sorted[sorted.length - 1];
  return pick?.url || pick?.link || '';
}

function track(s) {
  if (!s?.id) return null;
  const primary = s.artists?.primary?.length ? s.artists.primary
    : String(s.primaryArtists || s.singers || '').split(',').map((name) => ({ name: name.trim() }));
  return {
    id: String(s.id), title: dec(s.name || s.title),
    artist: primary.map((a) => dec(a.name)).filter(Boolean).join(', '),
    album: dec(typeof s.album === 'string' ? s.album : s.album?.name || ''),
    duration: +s.duration || 0, art: img(s.image, 500), artSmall: img(s.image, 150),
    urls: (s.downloadUrl || []).map((u) => ({ q: parseInt(u.quality) || 0, url: u.url || u.link }))
      .filter((u) => u.url),
  };
}
const dedupe = (list) => {
  const seen = new Set();
  return list.filter((t) => t && !seen.has(t.id) && seen.add(t.id));
};

export async function searchSongs(q) {
  const d = await saavn('/search/songs?query=' + encodeURIComponent(q) + '&limit=30');
  return dedupe((d.results || []).map(track));
}

export async function homeShelves() {
  const defs = [
    ['Trending in India', async () => (await saavn('/playlists?id=47599074&limit=20')).songs],
    ['New releases', async () => (await saavn('/search/songs?query=new%20hindi%20songs&limit=20')).results],
    ['Romantic hits', async () => (await saavn('/search/songs?query=romantic%20hindi%20songs&limit=20')).results],
    ['Punjabi hits', async () => (await saavn('/search/songs?query=punjabi%20hits&limit=20')).results],
  ];
  const out = await Promise.allSettled(defs.map(async ([title, fn]) =>
    ({ title, items: dedupe(((await fn()) || []).map(track)) })));
  return out.filter((r) => r.status === 'fulfilled' && r.value.items.length).map((r) => r.value);
}

// 160kbps default: smooth on slow networks, still clear. Falls back to a
// fresh /songs lookup if the track came from storage without stream URLs.
export async function streamUrl(t) {
  let urls = t.urls || [];
  if (!urls.length) {
    const d = await saavn('/songs?ids=' + encodeURIComponent(t.id));
    urls = track(Array.isArray(d) ? d[0] : d)?.urls || [];
  }
  if (!urls.length) throw new Error('No stream for this song');
  const sorted = [...urls].sort((a, b) => a.q - b.q);
  return ([...sorted].reverse().find((u) => u.q <= 160) || sorted[0]).url;
}
