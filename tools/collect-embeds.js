'use strict';
// 采集 TMDB 嵌入式播放源候选 -> data/candidates.json
// 用法: node tools/collect-embeds.js
// 环境: GITHUB_TOKEN(可选, 提升 GitHub 发现)、DISCOVERY_LIMIT
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'candidates.json');
const SERVERS = path.join(ROOT, 'data', 'servers.json');
const GH = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
const DISCOVERY_LIMIT = Number(process.env.DISCOVERY_LIMIT || 25);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// 已知 TMDB embed 源种子（movie/tv 模板，占位符 {id} {s} {e}）
const SEED = [
  { id: 'cinezo', name: 'Cinezo Live', movie: 'https://player.cinezo.live/embed/movie/{id}', tv: 'https://player.cinezo.live/embed/tv/{id}/{s}/{e}' },
  { id: 'helium', name: 'Helium Multi-Lang', movie: 'https://helium.mov/embed/movie/{id}', tv: 'https://helium.mov/embed/tv/{id}/{s}/{e}' },
  { id: 'vidlink', name: 'VidLink Pro', movie: 'https://vidlink.pro/movie/{id}', tv: 'https://vidlink.pro/tv/{id}/{s}/{e}?autoplay=true' },
  { id: 'vidsrcvip', name: 'VidSrc TO VIP', movie: 'https://vidsrc.to/embed/movie/{id}', tv: 'https://vidsrc.to/embed/tv/{id}/{s}/{e}' },
  { id: 'vidfast', name: 'VidFast', movie: 'https://vidfast.vc/movie/{id}', tv: 'https://vidfast.vc/tv/{id}/{s}/{e}?autoPlay=true' },
  { id: 'vidbolt', name: 'VidBolt', movie: 'https://vidbolt.pro/embed/movie/{id}', tv: 'https://vidbolt.pro/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrc', name: 'VidSrc', movie: 'https://vidsrc.xyz/embed/movie/{id}', tv: 'https://vidsrc.xyz/embed/tv/{id}/{s}/{e}' },
  { id: 'multiembed', name: 'MultiEmbed', movie: 'https://multiembed.mov/?video_id={id}&tmdb=1', tv: 'https://multiembed.mov/?video_id={id}&tmdb=1&s={s}&e={e}' },
  { id: 'embed2', name: '2Embed', movie: 'https://www.2embed.cc/embed/{id}', tv: 'https://www.2embed.cc/embedtv/{id}&s={s}&e={e}' },
  { id: 'vidcore', name: 'VidCore', movie: 'https://vidcore.net/embed/movie/{id}', tv: 'https://vidcore.net/embed/tv/{id}/{s}/{e}' },
  { id: 'vidbinge', name: 'VidBinge', movie: 'https://vidbinge.dev/embed/movie/{id}', tv: 'https://vidbinge.dev/embed/tv/{id}/{s}/{e}' },
  { id: 'vidnest', name: 'VidNest', movie: 'https://vidnest.fun/movie/{id}', tv: 'https://vidnest.fun/tv/{id}/{s}/{e}' },
  { id: 'vidup', name: 'Vidup', movie: 'https://vidup.to/embed/movie/{id}', tv: 'https://vidup.to/embed/tv/{id}/{s}/{e}' },
  { id: 'videasy', name: 'Videasy', movie: 'https://player.videasy.net/movie/{id}', tv: 'https://player.videasy.net/tv/{id}/{s}/{e}' },
  { id: 'vidsrcicu', name: 'VidSrc ICU', movie: 'https://vidsrc.icu/embed/movie/{id}', tv: 'https://vidsrc.icu/embed/tv/{id}/{s}/{e}' },
  { id: 'moviesapi', name: 'MoviesAPI', movie: 'https://moviesapi.club/movie/{id}', tv: 'https://moviesapi.club/tv/{id}-{s}-{e}' },
  { id: 'embedsu', name: 'Embed.su', movie: 'https://embed.su/embed/movie/{id}', tv: 'https://embed.su/embed/tv/{id}/{s}/{e}' },
];

// 公开 provider 清单（README/JSON）用于“发现”更多 host -> 只按 movie/tv 模板启发式识别
const DISCOVERY_SOURCES = [
  'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/main/README.md',
  'https://raw.githubusercontent.com/ciarands/vidsrc-to-resolver/main/README.md',
  'https://raw.githubusercontent.com/rdwxth/vidsrc-to-proxy/main/README.md',
  'https://raw.githubusercontent.com/Piotrunius/NexVid/main/README.md',
];
const HOST_RE = /(?:vidsrc|vidlink|vidfast|vidbolt|vidcore|vidbinge|vidnest|vidup|videasy|cinezo|embed|2embed|multiembed|smashy|moviesapi|vixsrc|vidora|vidplay|vidsync)/i;

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ctrl.signal });
    if (!r.ok) return '';
    return await r.text();
  } catch { return ''; } finally { clearTimeout(t); }
}

function slug(host) {
  return host.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '').toLowerCase().slice(0, 24) || 'src';
}

async function discover(add) {
  const hosts = new Set();
  for (const src of DISCOVERY_SOURCES) {
    const text = await get(src);
    if (!text) { console.log('discovery skip(空):', src.split('/').pop()); continue; }
    const urls = text.match(/https?:\/\/[a-z0-9.\-]+/gi) || [];
    for (const u of urls) {
      const host = u.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
      if (/github|jsdelivr|githubusercontent|google|youtube|tmdb|schema|w3\.org|example/i.test(host)) continue;
      if (HOST_RE.test(host)) hosts.add(host);
    }
  }
  const list = [...hosts].slice(0, DISCOVERY_LIMIT);
  console.log('发现 host:', hosts.size, '检查前', list.length);
  for (const host of list) {
    add({
      id: slug(host),
      name: host,
      movie: `https://${host}/movie/{id}`,
      tv: `https://${host}/tv/{id}/{s}/{e}`,
      source: 'discovered',
    });
  }
}

(async () => {
  const map = new Map();
  const add = (it) => {
    if (!it || !it.movie || !it.tv) return;
    if (!/\{id\}/.test(it.movie) || !/\{id\}/.test(it.tv) || !/\{s\}/.test(it.tv) || !/\{e\}/.test(it.tv)) return;
    const key = it.id;
    if (!map.has(key)) map.set(key, {
      id: it.id, name: it.name, movie: it.movie, tv: it.tv, source: it.source || 'seed',
    });
  };

  SEED.forEach(add);
  console.log('种子源:', map.size);

  await discover(add);

  // 保留现有 servers.json 里的源，避免采集失败时丢已知项
  try {
    const cur = JSON.parse(fs.readFileSync(SERVERS, 'utf8')).sources || [];
    cur.forEach((s) => add({ id: s.id, name: s.name, movie: s.movie, tv: s.tv, source: 'existing' }));
  } catch {}

  const candidates = [...map.values()];
  fs.writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: candidates.length, candidates }, null, 2));
  console.log(`完成：候选去重后 ${candidates.length} 条 -> data/candidates.json`);
})();
