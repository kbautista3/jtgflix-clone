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
  { id: 'vidsrcparty', name: 'VidSrc Party', movie: 'https://vidsrc.party/embed/movie/{id}', tv: 'https://vidsrc.party/embed/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'smashystream', name: 'SmashyStream Player', movie: 'https://player.smashystream.com/playere.php?tmdb={id}', tv: 'https://player.smashystream.com/playere.php?tmdb={id}&season={s}&episode={e}', direct_stream: true },
  { id: 'vidsrcpm', name: 'VidSrc PM', movie: 'https://vidsrc.pm/embed/movie/{id}', tv: 'https://vidsrc.pm/embed/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'vidsrcsu', name: 'VidSrc SU', movie: 'https://vidsrc.su/embed/movie/{id}', tv: 'https://vidsrc.su/embed/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'vidfastpm', name: 'vidfast.pm', movie: 'https://vidfast.pm/movie/{id}', tv: 'https://vidfast.pm/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'vidfastbz', name: 'vidfast.bz', movie: 'https://vidfast.bz/movie/{id}', tv: 'https://vidfast.bz/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'vidrock', name: 'VidRock', movie: 'https://vidrock.net/embed/movie/{id}', tv: 'https://vidrock.net/embed/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'vidrockto', name: 'vidrock.to', movie: 'https://vidrock.to/embed/movie/{id}', tv: 'https://vidrock.to/embed/tv/{id}/{s}/{e}', direct_stream: true },
  { id: 'cinezo', name: 'Cinezo Live', movie: 'https://player.cinezo.live/embed/movie/{id}', tv: 'https://player.cinezo.live/embed/tv/{id}/{s}/{e}' },
  { id: 'helium', name: 'Helium Multi-Lang', movie: 'https://helium.mov/embed/movie/{id}', tv: 'https://helium.mov/embed/tv/{id}/{s}/{e}' },
  { id: 'vidlink', name: 'VidLink Pro', movie: 'https://vidlink.pro/movie/{id}', tv: 'https://vidlink.pro/tv/{id}/{s}/{e}?autoplay=true' },
  { id: 'vidsrcvip', name: 'VidSrc TO VIP', movie: 'https://vidsrc.to/embed/movie/{id}', tv: 'https://vidsrc.to/embed/tv/{id}/{s}/{e}' },
  { id: 'vidfast', name: 'VidFast', movie: 'https://vidfast.vc/movie/{id}', tv: 'https://vidfast.vc/tv/{id}/{s}/{e}?autoPlay=true' },
  { id: 'vidfastpro', name: 'vidfast.pro', movie: 'https://vidfast.pro/movie/{id}', tv: 'https://vidfast.pro/tv/{id}/{s}/{e}' },
  { id: 'vidfastin', name: 'vidfast.in', movie: 'https://vidfast.in/movie/{id}', tv: 'https://vidfast.in/tv/{id}/{s}/{e}' },
  { id: 'vidbolt', name: 'VidBolt', movie: 'https://vidbolt.pro/embed/movie/{id}', tv: 'https://vidbolt.pro/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcxyz', name: 'VidSrc XYZ', movie: 'https://vidsrc.xyz/embed/movie/{id}', tv: 'https://vidsrc.xyz/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcme', name: 'VidSrc ME', movie: 'https://vidsrc.me/embed/movie?tmdb={id}', tv: 'https://vidsrc.me/embed/tv?tmdb={id}&season={s}&episode={e}' },
  { id: 'vidsrcicu', name: 'VidSrc ICU', movie: 'https://vidsrc.icu/embed/movie/{id}', tv: 'https://vidsrc.icu/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcin', name: 'VidSrc IN', movie: 'https://vidsrc.in/embed/movie/{id}', tv: 'https://vidsrc.in/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcpro', name: 'VidSrc PRO', movie: 'https://vidsrc.pro/embed/movie/{id}', tv: 'https://vidsrc.pro/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrccc', name: 'VidSrc CC', movie: 'https://vidsrc.cc/v2/embed/movie/{id}', tv: 'https://vidsrc.cc/v2/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcnet', name: 'VidSrc NET', movie: 'https://vidsrc.net/embed/movie/{id}', tv: 'https://vidsrc.net/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcrip', name: 'VidSrc RIP', movie: 'https://vidsrc.rip/embed/movie/{id}', tv: 'https://vidsrc.rip/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcdev', name: 'VidSrc DEV', movie: 'https://vidsrc.dev/embed/movie/{id}', tv: 'https://vidsrc.dev/embed/tv/{id}/{s}/{e}' },
  { id: 'vsembed', name: 'VSEmbed', movie: 'https://vsembed.ru/embed/movie/{id}', tv: 'https://vsembed.ru/embed/tv/{id}/{s}/{e}' },
  { id: 'vsembedsu', name: 'VSEmbed SU', movie: 'https://vsembed.su/embed/movie/{id}', tv: 'https://vsembed.su/embed/tv/{id}/{s}/{e}' },
  { id: 'multiembed', name: 'MultiEmbed', movie: 'https://multiembed.mov/?video_id={id}&tmdb=1', tv: 'https://multiembed.mov/?video_id={id}&tmdb=1&s={s}&e={e}' },
  { id: 'embed2', name: '2Embed', movie: 'https://www.2embed.cc/embed/{id}', tv: 'https://www.2embed.cc/embedtv/{id}&s={s}&e={e}' },
  { id: 'embed2to', name: '2Embed TO', movie: 'https://2embed.to/embed/movie/{id}', tv: 'https://2embed.to/embed/tv/{id}/{s}/{e}' },
  { id: 'embed2skin', name: '2Embed Skin', movie: 'https://2embed.skin/embed/{id}', tv: 'https://2embed.skin/embedtv/{id}&s={s}&e={e}' },
  { id: 'embedsu', name: 'Embed.su', movie: 'https://embed.su/embed/movie/{id}', tv: 'https://embed.su/embed/tv/{id}/{s}/{e}' },
  { id: 'moviesapi', name: 'MoviesAPI', movie: 'https://moviesapi.club/movie/{id}', tv: 'https://moviesapi.club/tv/{id}-{s}-{e}' },
  { id: 'smashy', name: 'SmashyStream', movie: 'https://player.smashy.stream/movie/{id}', tv: 'https://player.smashy.stream/tv/{id}?s={s}&e={e}' },
  { id: 'vidcore', name: 'VidCore', movie: 'https://vidcore.net/embed/movie/{id}', tv: 'https://vidcore.net/embed/tv/{id}/{s}/{e}' },
  { id: 'vidbinge', name: 'VidBinge', movie: 'https://vidbinge.dev/embed/movie/{id}', tv: 'https://vidbinge.dev/embed/tv/{id}/{s}/{e}' },
  { id: 'vidnest', name: 'VidNest', movie: 'https://vidnest.fun/movie/{id}', tv: 'https://vidnest.fun/tv/{id}/{s}/{e}' },
  { id: 'vidup', name: 'Vidup', movie: 'https://vidup.to/embed/movie/{id}', tv: 'https://vidup.to/embed/tv/{id}/{s}/{e}' },
  { id: 'videasy', name: 'Videasy', movie: 'https://player.videasy.net/movie/{id}', tv: 'https://player.videasy.net/tv/{id}/{s}/{e}' },
  { id: 'videasynet', name: 'videasy.net', movie: 'https://videasy.net/movie/{id}', tv: 'https://videasy.net/tv/{id}/{s}/{e}' },
  { id: 'vixsrc', name: 'VixSrc', movie: 'https://vixsrc.to/movie/{id}', tv: 'https://vixsrc.to/tv/{id}/{s}/{e}' },
  { id: 'vidora', name: 'Vidora', movie: 'https://vidora.su/movie/{id}', tv: 'https://vidora.su/tv/{id}/{s}/{e}' },
  { id: 'vidzen', name: 'VidZen', movie: 'https://vidzen.io/embed/movie/{id}', tv: 'https://vidzen.io/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsync', name: 'VidSync', movie: 'https://vidsync.xyz/movie/{id}', tv: 'https://vidsync.xyz/tv/{id}/{s}/{e}' },
  { id: 'vidplay', name: 'VidPlay', movie: 'https://vidplay.site/embed/movie/{id}', tv: 'https://vidplay.site/embed/tv/{id}/{s}/{e}' },
];

// 同类变体域名（很多镜像会换后缀，逐个验证，能用的自动启用）
const SEED_EXTRA = [
  { id: 'vidnestxyz', name: 'vidnest.xyz', movie: 'https://vidnest.xyz/movie/{id}', tv: 'https://vidnest.xyz/tv/{id}/{s}/{e}' },
  { id: 'vidnestpro', name: 'vidnest.pro', movie: 'https://vidnest.pro/movie/{id}', tv: 'https://vidnest.pro/tv/{id}/{s}/{e}' },
  { id: 'vidneston', name: 'vidnest.online', movie: 'https://vidnest.online/movie/{id}', tv: 'https://vidnest.online/tv/{id}/{s}/{e}' },
  { id: 'vidfastsu', name: 'vidfast.su', movie: 'https://vidfast.su/movie/{id}', tv: 'https://vidfast.su/tv/{id}/{s}/{e}' },
  { id: 'vidfastcc', name: 'vidfast.cc', movie: 'https://vidfast.cc/movie/{id}', tv: 'https://vidfast.cc/tv/{id}/{s}/{e}' },
  { id: 'vidfastnet', name: 'vidfast.net', movie: 'https://vidfast.net/movie/{id}', tv: 'https://vidfast.net/tv/{id}/{s}/{e}' },
  { id: 'vidfastlol', name: 'vidfast.lol', movie: 'https://vidfast.lol/movie/{id}', tv: 'https://vidfast.lol/tv/{id}/{s}/{e}' },
  { id: 'vidlinklive', name: 'vidlink.live', movie: 'https://vidlink.live/movie/{id}', tv: 'https://vidlink.live/tv/{id}/{s}/{e}' },
  { id: 'vidlinkcc', name: 'vidlink.cc', movie: 'https://vidlink.cc/movie/{id}', tv: 'https://vidlink.cc/tv/{id}/{s}/{e}' },
  { id: 'vidsrctop', name: 'vidsrc.top', movie: 'https://vidsrc.top/embed/movie/{id}', tv: 'https://vidsrc.top/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcvip2', name: 'vidsrc.vip', movie: 'https://vidsrc.vip/embed/movie/{id}', tv: 'https://vidsrc.vip/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcone', name: 'vidsrc.one', movie: 'https://vidsrc.one/embed/movie/{id}', tv: 'https://vidsrc.one/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcfun', name: 'vidsrc.fun', movie: 'https://vidsrc.fun/embed/movie/{id}', tv: 'https://vidsrc.fun/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrclol', name: 'vidsrc.lol', movie: 'https://vidsrc.lol/embed/movie/{id}', tv: 'https://vidsrc.lol/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcuk', name: 'vidsrc.uk', movie: 'https://vidsrc.uk/embed/movie/{id}', tv: 'https://vidsrc.uk/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrccam', name: 'vidsrc.cam', movie: 'https://vidsrc.cam/embed/movie/{id}', tv: 'https://vidsrc.cam/embed/tv/{id}/{s}/{e}' },
  { id: 'vidsrcstream', name: 'vidsrc.stream', movie: 'https://vidsrc.stream/embed/movie/{id}', tv: 'https://vidsrc.stream/embed/tv/{id}/{s}/{e}' },
  { id: 'vidupcc', name: 'vidup.cc', movie: 'https://vidup.cc/embed/movie/{id}', tv: 'https://vidup.cc/embed/tv/{id}/{s}/{e}' },
  { id: 'vidcoreio', name: 'vidcore.io', movie: 'https://vidcore.io/embed/movie/{id}', tv: 'https://vidcore.io/embed/tv/{id}/{s}/{e}' },
  { id: 'vidbingecom', name: 'vidbinge.com', movie: 'https://vidbinge.com/embed/movie/{id}', tv: 'https://vidbinge.com/embed/tv/{id}/{s}/{e}' },
  { id: 'vidbingepro', name: 'vidbinge.pro', movie: 'https://vidbinge.pro/embed/movie/{id}', tv: 'https://vidbinge.pro/embed/tv/{id}/{s}/{e}' },
  { id: 'videasysite', name: 'videasy.site', movie: 'https://videasy.site/movie/{id}', tv: 'https://videasy.site/tv/{id}/{s}/{e}' },
  { id: 'videasypro', name: 'videasy.pro', movie: 'https://videasy.pro/movie/{id}', tv: 'https://videasy.pro/tv/{id}/{s}/{e}' },
  { id: 'embed2org', name: '2embed.org', movie: 'https://2embed.org/embed/{id}', tv: 'https://2embed.org/embedtv/{id}&s={s}&e={e}' },
  { id: 'embed2stream', name: '2embed.stream', movie: 'https://2embed.stream/embed/{id}', tv: 'https://2embed.stream/embedtv/{id}&s={s}&e={e}' },
  { id: 'vidsrcwtf', name: 'vidsrc.wtf', movie: 'https://vidsrc.wtf/embed/movie/{id}', tv: 'https://vidsrc.wtf/embed/tv/{id}/{s}/{e}' },
];

// 公开 provider 清单（README/JSON）用于“发现”更多 host -> 只按 movie/tv 模板启发式识别
const DISCOVERY_SOURCES = [
  'https://raw.githubusercontent.com/Zenda-Cross/vega-providers/main/README.md',
  'https://raw.githubusercontent.com/ciarands/vidsrc-to-resolver/main/README.md',
  'https://raw.githubusercontent.com/rdwxth/vidsrc-to-proxy/main/README.md',
  'https://raw.githubusercontent.com/Piotrunius/NexVid/main/README.md',
  'https://raw.githubusercontent.com/movie-web/providers/main/README.md',
];
const HOST_RE = /(?:vidsrc|vidlink|vidfast|vidbolt|vidcore|vidbinge|vidnest|vidup|videasy|cinezo|embed|2embed|multiembed|smashy|moviesapi|vixsrc|vidora|vidplay|vidsync|vidzen|vsembed|helium|vidrock)/i;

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
      ...(it.direct_stream ? { direct_stream: true } : {}),
    });
  };

  SEED.concat(SEED_EXTRA).forEach(add);
  console.log('种子源:', map.size);

  await discover(add);

  // 保留现有 servers.json 里的源，避免采集失败时丢已知项
  try {
    const cur = JSON.parse(fs.readFileSync(SERVERS, 'utf8')).sources || [];
    cur.forEach((s) => add({ id: s.id, name: s.name, movie: s.movie, tv: s.tv, source: 'existing', direct_stream: s.direct_stream }));
  } catch {}

  const candidates = [...map.values()];
  fs.writeFileSync(OUT, JSON.stringify({ updatedAt: new Date().toISOString(), count: candidates.length, candidates }, null, 2));
  console.log(`完成：候选去重后 ${candidates.length} 条 -> data/candidates.json`);
})();
