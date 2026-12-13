'use strict';
// éªŒè¯ TMDB embed æºï¼šå€™é€‰ + çŽ°æœ‰æ¸…å• -> HTTP é¢„ç­› -> çœŸå®žæ— å¤´ Chromium å®žæµ‹ movie/tv æ ·æœ¬
// äº§å‡º data/servers.json / data/verified.json / data/verify_status.json
// ç”¨æ³•: node tools/verify-embeds.js
// çŽ¯å¢ƒ:
//   SAMPLE_MOVIE_ID(é»˜è®¤550) SAMPLE_TV_ID(é»˜è®¤1399) SAMPLE_SEASON(1) SAMPLE_EPISODE(1)
//   MAX_CANDIDATES(é»˜è®¤60) MAX_CONCURRENCY(é»˜è®¤4) MIN_VERIFIED(é»˜è®¤2) MAX_SERVERS(é»˜è®¤20)
//   BROWSER_WAIT_MS(é»˜è®¤4500) CLICK_WAIT_MS(é»˜è®¤2500) CHROME_PATH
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

// å·²çŸ¥å¯ç”¨ç™½åå•ï¼šæœ¬è½®æ²¡éªŒå‡ºä¹Ÿå¼ºåˆ¶ä¿ç•™ï¼ˆæ ‡è®° verified:falseï¼‰
const WHITELIST = (process.env.PROVIDER_WHITELIST || 'cinezo,vidlink,vidsrcvip,vidfast').split(',').map((s) => s.trim()).filter(Boolean);

const PARKED = /(for sale|has expired|domain may be|buy this domain|this domain|åŸŸå.*(å‡ºå”®|è½¬è®©|è¿‡æœŸ)|ç½‘ç«™.*(å‡ºå”®|è½¬è®©)|é…èµ„)/i;
const GAMB = /(æ¾³é—¨|åšå½©|å¨±ä¹åœº|æ³¨å†Œé€|æ£‹ç‰Œ|å½©ç¥¨|å°Šé¾™|å¤ªé˜³åŸŽ|å¨å°¼æ–¯|çœŸäººè§†è®¯|æ•é±¼|æŠ•æ³¨|ç”µå­æ¸¸è‰º|é¦–å­˜|è¿”æ°´|å…­åˆå½©)/;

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
  // å‡ºç”»é¢ æˆ– æŠ“åˆ°åª’ä½“æµ éƒ½ç®—å¯ç”¨
  return { ok: playing || mediaHits > 0, playing, mediaHits, latencyMs: Date.now() - started };
}

(async () => {
  if (!chromium) { console.error('ç¼ºå°‘ playwright/playwright-coreï¼Œè¯·å…ˆ npm i -D playwright'); process.exit(1); }

  const prev = (() => { try { return JSON.parse(fs.readFileSync(SERVERS, 'utf8')); } catch { return { sources: [] }; } })();
  const prevById = new Map((prev.sources || []).map((s) => [s.id, s]));
  let cands = [];
  try { cands = JSON.parse(fs.readFileSync(CAND, 'utf8')).candidates || []; } catch {}
  if (!cands.length) cands = (prev.sources || []).map((s) => ({ id: s.id, name: s.name, movie: s.movie, tv: s.tv }));

  const map = new Map();
  for (const c of cands) if (c && c.id && !map.has(c.id)) map.set(c.id, c);
  for (const s of prev.sources || []) if (s && s.id && !map.has(s.id)) map.set(s.id, s);
  const all = [...map.values()].slice(0, MAX_TEST);

  // é¢„ç­›ï¼ˆmovie æ¨¡æ¿ï¼‰
  const survivors = [];
  let pi = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (pi < all.length) {
      const it = all[pi++];
      if (await prefilter(fill(it.movie, MOVIE_IDS[0]))) survivors.push(it);
    }
  }));
  // ç™½åå•å¼ºåˆ¶è¿›å…¥
  for (const w of WHITELIST) {
    const it = map.get(w);
    if (it && !survivors.find((s) => s.id === w)) survivors.unshift(it);
  }
  console.log('å€™é€‰:', all.length, '| é¢„ç­›é€šè¿‡:', survivors.length, '| ç™½åå•:', WHITELIST.join(','));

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
      // å¤šçƒ­é—¨æ ·æœ¬ï¼šä»»ä¸€ movie æ ·æœ¬å‡ºç”»é¢å³ç®— movie å¯ç”¨ï¼ˆé™ä½Žå•ç‰‡æºè¯¯æ€ï¼‰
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
      console.log((­Á±…åÍ=¸¹±•¹Ñ €ü€=,€€€œ€è€¹¼€€€œ¤€¬MÑÉ¥¹œ¡¥Ð¹¹…µ”¤¹Í±¥” À°€Äà¤¹Á…‘¹ Äà¤€¬€œlœ€¬Á±…åÍ=¸¹©½¥¸ œ°œ¤€¬€t€œ€¬€¡¥Í¥¹¥Ñ”¡±…Ñ•¹å5Ì¤€ü±…Ñ•¹å5Ì€¬€µÌœ€è€œœ¤¤ì(€€€ô(€ô¤¤ì(€…Ý…¥Ð‰É½ÝÍ•È¹±½Í” ¤ì((€½¹ÍÐ¹½Ü€ô…Ñ”¹¹½Ü ¤ì(€½¹ÍÐÙ•É¥™¥•€ômtì(€™½È€¡½¹ÍÐ¥Ð½˜ÍÕÉÙ¥Ù½ÉÌ¤ì(€€€½¹ÍÐÈ€ôÉ•ÍÕ±ÑÌ¹•Ð¡¥Ð¹¥¤ñðì½¬è™…±Í”°Á±…åÍ=¸èmt°±…Ñ•¹å5Ìè€å”äôì(€€€½¹ÍÐ™½É•€ô]!%Q1%MP¹¥¹±Õ‘•Ì¡¥Ð¹¥¤ì(€€€¥˜€ …È¹½¬€˜˜€…™½É•¤½¹Ñ¥¹Õ”ì(€€€Ù•É¥™¥•¹ÁÕÍ ¡ì(€€€€€¥è¥Ð¹¥°(€€€€€¹…µ”è¥Ð¹¹…µ”°(€€€€€•¹…‰±•è€„…È¹½¬°€¼¼ƒ–>«šr'šr³¢ö»žr–º{–ëžRï¦v‹žjš&7¦îc¢º“–B¿žR£¾ò#žV3¦v‹–æË–¾ò$(€€€€€Ù•É¥™¥•è€„…È¹½¬°(€€€€€µ½Ù¥”è¥Ð¹µ½Ù¥”°(€€€€€ÑØè¥Ð¹ÑØ°(€€€€€±…Ñ•¹å5Ìè¥Í¥¹¥Ñ”¡È¹±…Ñ•¹å5Ì¤€üÈ¹±…Ñ•¹å5Ì€è¹Õ±°°(€€€€€Á±…åÍ=¸èÈ¹Á±…åÍ=¸°(€€€€€±…ÍÑ¡•¬è¹½Ü°(€€€ô¤ì(€ô(€Ù•É¥™¥•¹Í½ÉÐ ¡„°ˆ¤€ôø€¡„¹±…Ñ•¹å5Ì€üü€å”ä¤€´€¡ˆ¹±…Ñ•¹å5Ì€üü€å”ä¤¤ì(€½¹ÍÐÍ•±•Ñ•€ôÙ•É¥™¥•¹Í±¥” À°5a}MIYIL¤ì((€€¼¼ƒšr³¢ö»šÊ‡¢Š¯šÖ/–"Ãžjš^‹šr'šêC¾òk’þwžVg¾ò#’â7–nƒŠsšÊ‡šÖ/Šw¢3¢Š¯–"ƒ¾òo–>«¢Ž–&«ŠsšÖ/’ê’ö–’Ç¢Ò—Šwžj¾ò$(€½¹ÍÐÑ•ÍÑ•‘%‘Ì€ô¹•ÜM•Ð¡ÍÕÉÙ¥Ù½ÉÌ¹µ…À ¡Ì¤€ôøÌ¹¥¤¤ì(€½¹ÍÐ­•ÁÑU¹Ñ•ÍÑ•€ô€¡ÁÉ•Ø¹Í½ÕÉ•Ìñðmt¤(€€€€¹™¥±Ñ•È ¡Ì¤€ôøÌ€˜˜Ì¹¥€˜˜Ì¹µ½Ù¥”€˜˜Ì¹ÑØ€˜˜€…Ñ•ÍÑ•‘%‘Ì¹¡…Ì¡Ì¹¥¤¤(€€€€¹µ…À ¡Ì¤€ôø€¡ì€¸¸¹Ì°•¹…‰±•è™…±Í”°Ù•É¥™¥•è™…±Í”°Á±…åÍ=¸èmtô¤¤ì€¼¼ƒšr³¢ö»šÊ‡šÖ/–"À€´øƒ’â7–B¿žR£’âS’â7–ºžžÃ–>¿žR (€½¹ÍÐ™¥¹…±M½ÕÉ•Ì€ôl(€€€€¸¸¹Í•±•Ñ•°(€€€€¸¸¹­•ÁÑU¹Ñ•ÍÑ•¹™¥±Ñ•È ¡Ì¤€ôø€…Í•±•Ñ•¹™¥¹ ¡à¤€ôøà¹¥€ôôôÌ¹¥¤¤°(€tì((€½¹ÍÐ½Ù•É…”€ôì(€€€µ½Ù¥”èÍ•±•Ñ•¹™¥±Ñ•È ¡Ì¤€ôø€¡Ì¹Á±…åÍ=¸ñðmt¤¹¥¹±Õ‘•Ì µ½Ù¥”œ¤¤¹±•¹Ñ °(€€€ÑØèÍ•±•Ñ•¹™¥±Ñ•È ¡Ì¤€ôø€¡Ì¹Á±…åÍ=¸ñðmt¤¹¥¹±Õ‘•Ì ÑØœ¤¤¹±•¹Ñ °(€ôì(€½¹ÍÐÍÑ…ÑÕÍ	…Í”€ôì(€€€…Ðè¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤°(€€€…¹‘¥‘…Ñ•Ìè…±°¹±•¹Ñ °(€€€ÁÉ•™¥±Ñ•ÉA…ÍÍ•èÍÕÉÙ¥Ù½ÉÌ¹±•¹Ñ °(€€€Ñ•ÍÑ•èÍÕÉÙ¥Ù½ÉÌ¹±•¹Ñ °(€€€Ù•É¥™¥•èÍ•±•Ñ•¹™¥±Ñ•È ¡Ì¤€ôøÌ¹Ù•É¥™¥•¤¹±•¹Ñ °(€€€Í•±•Ñ•èÍ•±•Ñ•¹±•¹Ñ °(€€€­•ÁÑU¹Ñ•ÍÑ•è™¥¹…±M½ÕÉ•Ì¹±•¹Ñ €´Í•±•Ñ•¹±•¹Ñ °(€€€ÁÉ•Ù¹…‰±•èÁÉ•Ù¹…‰±•‘½Õ¹Ð°(€€€™±½½È°(€€€µ¥¹I•ÅÕ¥É•è5%9}YI%%°(€€€Í…µÁ±•Ìèìµ½Ù¥•Ìè5=Y%}%L°ÑÙÌèQY}%L°Í•…Í½¸èMM=8°•Á¥Í½‘”èA%M=ô°(€€€½Ù•É…”°(€€€Ý¡¥Ñ•±¥ÍÐè]!%Q1%MP°(€ôì((€½¹ÍÐÁÉ•Ù¹…‰±•‘½Õ¹Ð€ô€¡ÁÉ•Ø¹Í½ÕÉ•Ìñðmt¤¹™¥±Ñ•È ¡Ì¤€ôøÌ¹•¹…‰±•€„ôô™…±Í”¤¹±•¹Ñ ì(€½¹ÍÐÙ•É¥™¥•‘½Õ¹Ð€ôÍ•±•Ñ•¹™¥±Ñ•È ¡Ì¤€ôøÌ¹Ù•É¥™¥•¤¹±•¹Ñ ì(€€¼¼ƒ’â7–¢ºãš*+’â+’âž&#–ÞË–B¿žR£žjšVÃ¦?Šs¦f7žêŸŠw¾ò#’êGž®¼%@ƒ–âã¢Š¯šêC–Â¾ò3¦ª3–ú_–ÂG’â7’î¢†£šêC–v?’ê¾ò$(€½¹ÍÐ™±½½È€ô5…Ñ ¹µ…à¡5%9}YI%%°5…Ñ ¹µ¥¸¡ÁÉ•Ù¹…‰±•‘½Õ¹Ð°5a}MIYIL¤¤ì((€¥˜€¡Ù•É¥™¥•‘½Õ¹Ð€ð™±½½È¤ì(€€€™Ì¹ÝÉ¥Ñ•¥±•Må¹Œ¡MQQUL°)M=8¹ÍÑÉ¥¹¥™ä¡ì½¬è™…±Í”°É•…Í½¸èÙ•É¥™¥•€‘íÙ•É¥™¥•‘½Õ¹Ñô€ð™±½½È€‘í™±½½Éô€¡ÁÉ•Ù¹…‰±•€‘íÁÉ•Ù¹…‰±•‘½Õ¹Ñô¤ì­•ÁÐÁÉ•Ù¥½ÕÍ€°€¸¸¹ÍÑ…ÑÕÍ	…Í”ô°¹Õ±°°€È¤¤ì(€€€½¹Í½±”¹Ý…É¸¡m-Atƒ¦ª3¢¾¦k¢þ€‘íÙ•É¥™¥•‘½Õ¹Ñô€ðƒ’â/¦f@€‘í™±½½É÷¾ò#’â+’âž&#–B¿žR €‘íÁÉ•Ù¹…‰±•‘½Õ¹Ñ÷¾ò'¾ò3’þwžVg’â+’âž& Í•ÉÙ•ÉÌ¹©Í½¹€¤ì(€€€ÁÉ½•ÍÌ¹•á¥Ð À¤ì(€ô((€™Ì¹ÝÉ¥Ñ•¥±•Må¹Œ¡MIYIL°)M=8¹ÍÑÉ¥¹¥™ä¡ìÕÁ‘…Ñ•‘Ðè¹•Ü…Ñ” ¤¹Ñ½%M=MÑÉ¥¹œ ¤°•¹•É…Ñ•‘	äè€Ù•É¥™äµ•µ‰•‘Ì¹©Ìœ°Í½ÕÉ•Ìè™¥¹…±M½ÕÉ•Ìô°¹Õ±°°€È¤¤ì(€™Ì¹ÝÉ¥Ñ•¥±•Må¹Œ¡YI%%°)M=8¹ÍÑÉ¥¹¥™ä¡ì€¸¸¹ÍÑ…ÑÕÍ	…Í”°½Õ¹Ðè™¥¹…±M½ÕÉ•Ì¹±•¹Ñ °É•ÍÕ±ÑÌèÍ•±•Ñ•¹µ…À ¡Ì¤€ôø€¡ì¥èÌ¹¥°¹…µ”èÌ¹¹…µ”°Ù•É¥™¥•èÌ¹Ù•É¥™¥•°Á±…åÍ=¸èÌ¹Á±…åÍ=¸°±…Ñ•¹å5ÌèÌ¹±…Ñ•¹å5Ìô¤¤ô°¹Õ±°°€È¤¤ì(€™Ì¹ÝÉ¥Ñ•¥±•Må¹Œ¡MQQUL°)M=8¹ÍÑÉ¥¹¥™ä¡ì½¬èÑÉÕ”°€¸¸¹ÍÑ…ÑÕÍ	…Í”ô°¹Õ±°°€È¤¤ì(€½¹Í½±”¹±½œ¡)M=8¹ÍÑÉ¥¹¥™ä¡ì½¬èÑÉÕ”°Í•±•Ñ•èÍ•±•Ñ•¹±•¹Ñ °Ñ½Ñ…°è™¥¹…±M½ÕÉ•Ì¹±•¹Ñ °½Ù•É…”ô¤¤ì)ô¤ ¤ì(