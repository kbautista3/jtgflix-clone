'use strict';
// 唯一的生产清单写入口：把"连续 N 次都通过闸门"的验证报告合并进 servers.json。
//
// 设计（P0/P1 + 连续闸门）：
//   - verify-embeds.js 只出报告，绝不写 servers.json
//   - push-servers.js 只推报告，绝不推 servers.json
//   - 本脚本是唯一允许 PUT data/servers.json 的地方
//   - 默认从 GitHub 读最近 N 份报告（不可篡改），本地状态不参与判定
//   - 连续 N 份报告里，远端所有 direct_stream 源都必须 verified + playsOn 齐全，
//     否则拒绝发布——一次抖动不会放行，防止把好源误禁用
//   - 字段级合并：只更新验证结果字段，保留 direct_stream / 模板 / 人工标注
//   - 乐观锁 PUT 带 sha，409 重试
//
// 用法：
//   node tools/publish-servers.js                    # 用 GitHub 最近 N 份报告
//   MIN_CONSECUTIVE=3 node tools/publish-servers.js  # 改闸门次数
//   REPORT=local.json GATE_SKIP=1 node ...           # 本地调试（跳过远端闸门）
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SERVERS_REMOTE = 'data/servers.json';
const REPORTS_DIR = 'data/reports';
const OWNER = process.env.SYNC_OWNER || 'kbautista3';
const REPO = process.env.SYNC_REPO || 'jtgflix-clone';
const BRANCH = process.env.SYNC_BRANCH || 'main';
const MAX_RETRY = Number(process.env.PUBLISH_RETRY || 3);
const N = Number(process.env.MIN_CONSECUTIVE || 2);
const GATE_SKIP = process.env.GATE_SKIP === '1';
const BASE = `https://api.github.com/repos/${OWNER}/${REPO}/contents`;
const RAW = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}`;

function loadToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
    const m = env.match(/^\s*GITHUB_TOKEN\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  } catch {}
  return '';
}
function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'jtgflix-publish',
    'Content-Type': 'application/json',
  };
}

async function getRemote(h) {
  const r = await fetch(`${BASE}/${SERVERS_REMOTE}?ref=${BRANCH}`, { headers: h });
  if (!r.ok) throw new Error(`读取远端 servers.json 失败: HTTP ${r.status}`);
  const j = await r.json();
  const text = Buffer.from(j.content || '', 'base64').toString('utf8');
  return { sha: j.sha, text, data: JSON.parse(text) };
}

// 取 GitHub 上最近 N 份 local-verify 报告（按文件名内 ISO 时间戳倒序）。
async function fetchReports(h, n) {
  const r = await fetch(`${BASE}/${REPORTS_DIR}?ref=${BRANCH}`, { headers: h });
  if (!r.ok) throw new Error(`读取报告目录失败: HTTP ${r.status}`);
  const list = await r.json();
  const names = list
    .filter(x => x.type === 'file' && /^local-verify-.*\.json$/.test(x.name))
    .map(x => x.name)
    .sort()
    .reverse()
    .slice(0, n);
  const out = [];
  for (const name of names) {
    const rr = await fetch(`${RAW}/${REPORTS_DIR}/${name}`, { headers: h });
    if (!rr.ok) throw new Error(`读取报告 ${name} 失败: HTTP ${rr.status}`);
    out.push({ name, data: await rr.json() });
  }
  return out;
}

// 闸门：每份报告里，远端所有直连源都必须 verified 且 movie+tv 齐全。
function reportPasses(report, directIds) {
  const byId = new Map((report.results || []).map(r => [r.id, r]));
  const failed = [];
  for (const id of directIds) {
    const r = byId.get(id);
    const plays = (r && r.playsOn) || [];
    if (!r || !r.verified || !plays.includes('movie') || !plays.includes('tv')) {
      failed.push(id);
    }
  }
  return { ok: failed.length === 0, failed };
}

// 字段级合并：远端为基底，报告只覆盖"验证结果字段"，保留人工/客户端标注。
function merge(remoteData, report) {
  const results = new Map((report.results || []).map(r => [r.id, r]));
  const now = Date.now();
  const sources = (remoteData.sources || []).map(s => {
    const r = results.get(s.id);
    if (!r) return s;                       // 报告没覆盖到的源：原样保留，绝不动
    return {
      ...s,                                 // 保留 id/name/movie/tv/direct_stream 等全部原字段
      verified: !!r.verified,
      enabled: !!r.verified && r.playsOn && r.playsOn.length > 0,
      playsOn: r.playsOn || [],
      latencyMs: Number.isFinite(r.latencyMs) ? r.latencyMs : s.latencyMs,
      lastCheck: now,
    };
  });
  return { ...remoteData, sources, updatedAt: new Date().toISOString(),
           generatedBy: 'publish-servers.js (gated field-level merge)' };
}

function guard(remoteData, merged, report) {
  const remoteDirect = (remoteData.sources || []).filter(s => s.enabled && s.direct_stream).length;
  const mergedDirect = (merged.sources || []).filter(s => s.enabled && s.direct_stream).length;
  const mergedEnabled = (merged.sources || []).filter(s => s.enabled).length;
  if (!(report.results || []).length) throw new Error('报告无 results，拒绝发布');
  if (mergedEnabled < 3) throw new Error(`合并后启用源仅 ${mergedEnabled} 个(<3)，拒绝发布`);
  if (mergedDirect < remoteDirect) {
    throw new Error(`合并后直连 ${mergedDirect} < 远端 ${remoteDirect}，疑似回退，拒绝发布`);
  }
  return { remoteDirect, mergedDirect, mergedEnabled };
}

(async () => {
  const token = loadToken();
  if (!token) { console.error('[publish] 缺少 GITHUB_TOKEN'); process.exit(1); }
  const h = headers(token);

  const remote = await getRemote(h);
  const directIds = (remote.data.sources || []).filter(s => s.enabled && s.direct_stream).map(s => s.id);
  console.log(`[publish] 远端直连源 ${directIds.length} 个，闸门要求连续 ${N} 份报告全部通过`);

  let mergeReport;
  if (GATE_SKIP) {
    if (!process.env.REPORT) { console.error('[publish] GATE_SKIP=1 时必须给 REPORT'); process.exit(1); }
    mergeReport = JSON.parse(fs.readFileSync(process.env.REPORT, 'utf8'));
    console.warn('[publish] GATE_SKIP=1：跳过远端连续闸门（仅调试）');
  } else {
    let reports;
    try { reports = await fetchReports(h, N); }
    catch (e) { console.error(`[publish] ${e.message}`); process.exit(3); }
    if (reports.length < N) {
      console.error(`[publish] 闸门拒绝：只有 ${reports.length} 份报告，需要连续 ${N} 份`);
      process.exit(2);
    }
    for (const rep of reports) {
      const res = reportPasses(rep.data, directIds);
      if (!res.ok) {
        console.error(`[publish] 闸门拒绝：报告 ${rep.name} 未通过直连源: ${res.failed.join(', ')}`);
        process.exit(2);
      }
      console.log(`[publish]   报告 ${rep.name} 通过`);
    }
    mergeReport = reports[0].data;  // 最新那份
  }

  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    // 重读远端，保证 sha 最新（闸门期间可能有人推送）
    const fresh = await getRemote(h);
    const merged = merge(fresh.data, mergeReport);
    let stats;
    try { stats = guard(fresh.data, merged, mergeReport); }
    catch (e) { console.error(`[publish] 闸门拒绝: ${e.message}`); process.exit(2); }

    const content = Buffer.from(JSON.stringify(merged, null, 2) + '\n', 'utf8').toString('base64');
    const put = await fetch(`${BASE}/${SERVERS_REMOTE}`, {
      method: 'PUT', headers: h,
      body: JSON.stringify({
        message: `chore: publish verified feed (${stats.mergedEnabled} enabled / ${stats.mergedDirect} direct, gate ${N}x) [skip ci]`,
        content, sha: fresh.sha, branch: BRANCH,
      }),
    });
    if (put.ok) {
      const out = await put.json();
      console.log(`[publish] 已发布: ${merged.sources.length} 源 / ${stats.mergedEnabled} 启用 / ${stats.mergedDirect} 直连, commit ${out.commit && out.commit.sha ? out.commit.sha.slice(0,7) : '?'}`);
      return;
    }
    const body = await put.text();
    if (put.status === 409 && attempt < MAX_RETRY) {
      console.warn(`[publish] 冲突(sha 过期)，第 ${attempt} 次重试...`);
      continue;
    }
    console.error(`[publish] 推送失败 HTTP ${put.status}: ${body.slice(0, 200)}`);
    process.exit(1);
  }
  console.error('[publish] 重试耗尽');
  process.exit(1);
})();
