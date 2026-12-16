'use strict';
// 验证 TMDB embed 源：候选 + 现有清单 -> HTTP 预筛 -> 真实无头 Chromium 实测 movie/tv 样本
// 产出 data/servers.json / data/verified.json / data/verify_status.json
// 用法: node tools/verify-embeds.js
// 环境:
//   SAMPLE_MOVIE_ID(默认550) SAMPLE_TV_ID(默认1399) SAMPLE_SEASON(1) SAMPLE_EPISODE(1)
//   MAX_CANDIDATES(默认60) MAX_CONCURRENCY(默认4) MIN_VERIFIED(默认2) MAX_SERVERS(默认20)
//   BROWSER_WAIT_MS(默认4500) CLICK_WAIT_MS(默认2500) CHROME_PATH
const fs = require('fs');
const path = require('path');
let chromium;
try { chromium = require('playwright').chromium; }
catch { try { chromium = require('playwright-core').chromium; } catch { chromium = null; } }

const ROOT = path.join(__dirname, '..');
const SERVERS = path.join(ROOT, 'data', 'servers.json');
const CAND = path.join(ROOT, 'data', 'candidates.json');
const VERIFIED = path.join(ROOT, 'data', 'verified.json');
const STATUS = path.join(ROOT, 'data', 'verify_status.json');
// P1: local verification writes here ONLY. servers.json is production data and
// must never be touched by verify; publish-servers.js is its sole writer.
const LOCAL_REPORT = path.join(ROOT, 'data', 'local-verify-report.json');

const MOVIE_IDS = String(process.env.SAMPLE_MOVIE_IDS || process.env.SAMPLE_MOVIE_ID || '550,27205')
  .split(',').map((s) => s.trim()).filter(Boolean);
const TV_IDS = String(process.env.SAMPLE_TV_IDS || process.env.SAMPLE_TV_ID || '1399')
  .split(',').map((s) => s.trim()).filter(Boolean);
const SEASON = process.env.SAMPLE_SEASON || '1';
const EPISODE = process.env.SAMPLE_EPISODE || '1';
const MAX_TEST = Number(process.env.MAX_CANDIDATES || 60);
const MAX_CONC = Number(process.env.MAX_CONCURRENCY || 4);
const MIN_VERIFIED = Number(process.env.MIN_VERIFIED || 2);
const MAX_SERVERS = Number(process.env.MAX_SERVERS || 20);
const WAIT_MS = Number(process.env.BROWSER_WAIT_MS || 4500);
const CLICK_WAIT_MS = Number(process.env.CLICK_WAIT_MS || 2500);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

// 已知可用白名单：本轮没验出也强制保留（标记 verified:false）
const WHITELIST = (process.env.PROVIDER_WHITELIST || 'cinezo,vidlink,vidsrcvip,vidfast,vidrock,vidrockto,vidsrcparty,smashystream,vidsrcpm,vidsrcsu,vidfastpm,vidfastbz').split(',').map((s) => s.trim()).filter(Boolean);

const PARKED = /(for sale|has expired|domain may be|buy this domain|this domain|域名.*(出售|转让|过期)|网站.*(出售|转让)|配资)/i;
const GAMB = /(澳门|博彩|娱乐场|注册送|棋牌|彩票|尊龙|太阳城|威尼斯|真人视讯|捕鱼|投注|电子游艺|首存|返水|六合彩)/;

function fill(tpl, id, s, e) {
  return tpl.replace(/\{id\}/g, String(id)).replace(/\{s\}/g, String(s ?? 1)).replace(/\{e\}/g, String(e ?? 1));
}

async function prefilter(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://www.google.com/' }, redirect: 'follow', signal: ctrl.signal });
    if (!r.ok) return false;
    const body = await r.text();
    if (body.length < 200) return false;
    if (PARKED.test(body) || GAMB.test(body)) return false;
    return true;
  } catch { return false; } finally { clearTimeout(t); }
}

const EVAL = () => {
  const vs = [...document.querySelectorAll('video')];
  const videos = vs.map((v) => ({ rs: v.readyState, dur: (isFinite(v.duration) ? v.duration : 0), err: v.error ? v.error.code : 0, ct: v.currentTime || 0 }));
  return {
    playing: videos.some((x) => x.rs >= 2 && !x.err && (x.dur > 1 || x.ct > 0.2)),
    videos,
  };
};

async function testOne(ctx, url) {
  const page = await ctx.newPage();
  let mediaHits = 0;
  const started = Date.now();
  let playing = false;
  try {
    page.on('request', (req) => {
      const u = req.url();
      if (/\.m3u8(\?|$)|\.mp4(\?|$)|\/manifest|master\.m3u8/i.test(u)) mediaHits++;
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(WAIT_MS);
    let r = await page.evaluate(EVAL).catch(() => ({ playing: false, videos: [] }));
    playing = r.playing;
    if (!playing && mediaHits === 0) {
      const vp = await page.viewportSize().catch(() => null);
      await page.mouse.click(Math.round((vp?.width || 1000) / 2), Math.round((vp?.height || 640) / 2)).catch(() => {});
      await page.waitForTimeout(CLICK_WAIT_MS);
      r = await page.evaluate(EVAL).catch(() => ({ playing: false, videos: [] }));
      playing = r.playing;
    }
  } catch {}
  await page.close().catch(() => {});
  // 出画面 或 抓到媒体流 都算可用
  return { ok: playing || mediaHits > 0, playing, mediaHits, latencyMs: Date.now() - started };
}

(async () => {
  if (!chromium) { console.error('缺少 playwright/playwright-core，请先 npm i -D playwright'); process.exit(1); }

  const prev = (() => { try { return JSON.parse(fs.readFileSync(SERVERS, 'utf8')); } catch { return { sources: [] }; } })();
  const prevById = new Map((prev.sources || []).map((s) => [s.id, s]));
  let cands = [];
  try { cands = JSON.parse(fs.readFileSync(CAND, 'utf8')).candidates || []; } catch {}
  if (!cands.length) cands = (prev.sources || []).map((s) => ({ id: s.id, name: s.name, movie: s.movie, tv: s.tv }));

  const map = new Map();
  for (const c of cands) if (c && c.id && !map.has(c.id)) map.set(c.id, c);
  for (const s of prev.sources || []) if (s && s.id && !map.has(s.id)) map.set(s.id, s);
  const all = [...map.values()].slice(0, MAX_TEST);

  // 预筛（movie 模板）
  const survivors = [];
  let pi = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (pi < all.length) {
      const it = all[pi++];
      if (await prefilter(fill(it.movie, MOVIE_IDS[0]))) survivors.push(it);
    }
  }));
  // 白名单强制进入
  for (const w of WHITELIST) {
    const it = map.get(w);
    if (it && !survivors.find((s) => s.id === w)) survivors.unshift(it);
  }
  console.log('候选:', all.length, '| 预筛通过:', survivors.length, '| 白名单:', WHITELIST.join(','));

  const launchOpts = { headless: true, args: ['--no-sandbox', '--disable-gpu', '--mute-audio'] };
  if (process.env.CHROME_PATH) launchOpts.executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(launchOpts);
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 }, userAgent: UA });

  const results = new Map();
  let idx = 0;
  await Promise.all(Array.from({ length: MAX_CONC }, async () => {
    while (idx < survivors.length) {
      const it = survivors[idx++];
      let movieOk = false, tvOk = false, latencyMs = 9e9;
      // 多热门样本：任一 movie 样本出画面即算 movie 可用（降低单片源误杀）
      for (const mid of MOVIE_IDS) {
        const r = await testOne(ctx, fill(it.movie, mid));
        latencyMs = Math.min(latencyMs, r.latencyMs || 9e9);
        if (r.ok) { movieOk = true; break; }
      }
      if (movieOk) {
        for (const tid of TV_IDS) {
          const r = await testOne(ctx, fill(it.tv, tid, SEASON, EPISODE));
          latencyMs = Math.min(latencyMs, r.latencyMs || 9e9);
          if (r.ok) { tvOk = true; break; }
        }
      }
      const playsOn = [movieOk ? 'movie' : null, tvOk ? 'tv' : null].filter(Boolean);
      results.set(it.id, { ok: playsOn.length > 0, playsOn, latencyMs });
      console.log((playsOn.length ? 'OK   ' : 'no   ') + String(it.name).slice(0, 18).padEnd(18) + ' [' + playsOn.join(',') + '] ' + (isFinite(latencyMs) ? latencyMs + 'ms' : ''));
    }
  }));
  // Measure the browser's real egress BEFORE closing it (system proxy is inherited).
  let browserEgress = null;
  try {
    const pg = await ctx.newPage();
    const rr = await pg.goto('https://api.ipify.org?format=json', { timeout: 8000 }).catch(() => null);
    if (rr) browserEgress = JSON.parse(await rr.text()).ip;
    await pg.close().catch(() => {});
  } catch {}
  await browser.close();

  const now = Date.now();
  const verified = [];
  for (const it of survivors) {
    const r = results.get(it.id) || { ok: false, playsOn: [], latencyMs: 9e9 };
    const forced = WHITELIST.includes(it.id);
    if (!r.ok && !forced) continue;
    verified.push({
      id: it.id,
      name: it.name,
      enabled: !!r.ok, // 只有本轮真实出画面的才默认启用（界面干净）
      verified: !!r.ok,
      movie: it.movie,
      tv: it.tv,
      latencyMs: isFinite(r.latencyMs) ? r.latencyMs : null,
      playsOn: r.playsOn,
      lastCheck: now,
      ...(it.direct_stream ? { direct_stream: true } : {}),
    });
  }
  verified.sort((a, b) => (a.latencyMs ?? 9e9) - (b.latencyMs ?? 9e9));
  const selected = verified.slice(0, MAX_SERVERS);

  // 本轮没被测到的既有源：保留（不因“没测”而被删；只裁剪“测了但失败”的）
  const testedIds = new Set(survivors.map((s) => s.id));
  const keptUntested = (prev.sources || [])
    .filter((s) => s && s.id && s.movie && s.tv && !testedIds.has(s.id))
    .map((s) => ({ ...s, enabled: false, verified: false, playsOn: [] })); // 本轮没测到 -> 不启用且不宣称可用
  const finalSources = [
    ...selected,
    ...keptUntested.filter((s) => !selected.find((x) => x.id === s.id)),
  ];

  const coverage = {
    movie: selected.filter((s) => (s.playsOn || []).includes('movie')).length,
    tv: selected.filter((s) => (s.playsOn || []).includes('tv')).length,
  };
  const prevEnabledCount = (prev.sources || []).filter((s) => s.enabled !== false).length;
  const verifiedCount = selected.filter((s) => s.verified).length;
  // 不允许把上一版已启用的数量“降级”（云端 IP 常被源封，验得少不代表源坏了）
  const floor = Math.max(MIN_VERIFIED, Math.min(prevEnabledCount, MAX_SERVERS));

  const statusBase = {
    at: new Date().toISOString(),
    candidates: all.length,
    prefilterPassed: survivors.length,
    tested: survivors.length,
    verified: selected.filter((s) => s.verified).length,
    selected: selected.length,
    keptUntested: finalSources.length - selected.length,
    prevEnabled: prevEnabledCount,
    floor,
    minRequired: MIN_VERIFIED,
    samples: { movies: MOVIE_IDS, tvs: TV_IDS, season: SEASON, episode: EPISODE },
    coverage,
    whitelist: WHITELIST,
  };

  // 云端只采集 + 报告，绝不改写 servers.json（避免数据中心 IP 把可用源误杀）
  if (process.env.CLOUD_MODE === '1') {
    const report = {
      ok: true,
      mode: 'cloud-collect-only',
      note: 'cloud does not modify servers.json; local (residential) verification is authoritative',
      ...statusBase,
      testedResults: selected.map((s) => ({ id: s.id, name: s.name, verified: s.verified, playsOn: s.playsOn, latencyMs: s.latencyMs })),
    };
    fs.writeFileSync(path.join(ROOT, 'data', 'cloud_report.json'), JSON.stringify(report, null, 2));
    fs.writeFileSync(VERIFIED, JSON.stringify({ ...statusBase, count: selected.length, mode: 'cloud-collect-only', results: report.testedResults }, null, 2));
    fs.writeFileSync(STATUS, JSON.stringify({ ok: true, mode: 'cloud-collect-only', ...statusBase }, null, 2));
    console.log('[CLOUD] collect-only: servers.json untouched');
    process.exit(0);
  }

  if (verifiedCount < floor) {
    fs.writeFileSync(STATUS, JSON.stringify({ ok: false, reason: `verified ${verifiedCount} < floor ${floor} (prevEnabled ${prevEnabledCount}); report only, servers.json untouched`, ...statusBase }, null, 2));
    console.warn(`[REPORT-ONLY] 验证通过 ${verifiedCount} < 下限 ${floor}（上一版启用 ${prevEnabledCount}）；只出报告，servers.json 不改写`);
  }

  // P1: NEVER write servers.json. Emit a report that publish-servers.js merges.
  // browserEgress was measured above, before browser.close().
  const report = {
    ...statusBase,
    count: finalSources.length,
    mode: 'local-residential',
    note: 'verify never modifies servers.json; publish-servers.js is the sole writer',
    egress: browserEgress ? { ip: browserEgress, measuredBy: 'playwright-browser-inherits-system-proxy' } : null,
    results: selected.map((s) => ({ id: s.id, name: s.name, verified: s.verified, playsOn: s.playsOn, latencyMs: s.latencyMs })),
  };
  fs.writeFileSync(LOCAL_REPORT, JSON.stringify(report, null, 2));
  fs.writeFileSync(VERIFIED, JSON.stringify({ ...statusBase, count: finalSources.length, results: report.results }, null, 2));
  fs.writeFileSync(STATUS, JSON.stringify({ ok: verifiedCount >= floor, ...statusBase }, null, 2));
  console.log(JSON.stringify({ ok: true, mode: 'report-only', selected: selected.length, total: finalSources.length, coverage, report: LOCAL_REPORT }));
})();
