'use strict';
// 唯一的生产清单写入口：把本地验证报告合并进远端 servers.json。
//
// 关键设计（P0/P1 的核心）：
//   - verify-embeds.js 只产出报告，绝不写 servers.json
//   - push-servers.js 只推报告，绝不推 servers.json
//   - 本脚本是唯一允许 PUT data/servers.json 的地方
//   - 字段级合并：只更新验证结果字段，保留 direct_stream / 模板 / 人工标注
//   - 乐观锁：PUT 带 sha，冲突就重读重试，杜绝 stale write 覆盖
//
// 需要 GITHUB_TOKEN（contents:write）。用法：
//   node tools/publish-servers.js            # 用 data/local-verify-report.json
//   REPORT=path/to/report.json node ...      # 指定报告
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPORT = process.env.REPORT || path.join(ROOT, 'data', 'local-verify-report.json');
const SERVERS_REMOTE = 'data/servers.json';
const OWNER = process.env.SYNC_OWNER || 'kbautista3';
const REPO = process.env.SYNC_REPO || 'jtgflix-clone';
const BRANCH = process.env.SYNC_BRANCH || 'main';
const MAX_RETRY = Number(process.env.PUBLISH_RETRY || 3);

function loadToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
    const m = env.match(/^\s*GITHUB_TOKEN\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  } catch {}
  return '';
}

const API = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${SERVERS_REMOTE}`;
function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'jtgflix-publish',
    'Content-Type': 'application/json',
  };
}

async function getRemote(h) {
  const r = await fetch(`${API}?ref=${BRANCH}`, { headers: h });
  if (!r.ok) throw new Error(`读取远端 servers.json 失败: HTTP ${r.status}`);
  const j = await r.json();
  return {
    sha: j.sha,
    text: Buffer.from(j.content || '', 'base64').toString('utf8'),
    data: JSON.parse(Buffer.from(j.content || '', 'base64').toString('utf8')),
  };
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
  const merged = { ...remoteData, sources, updatedAt: new Date().toISOString(),
                   generatedBy: 'publish-servers.js (field-level merge)' };
  return merged;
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
  if (!fs.existsSync(REPORT)) { console.error(`[publish] 报告不存在: ${REPORT}`); process.exit(1); }
  const report = JSON.parse(fs.readFileSync(REPORT, 'utf8'));
  const h = headers(token);

  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    const remote = await getRemote(h);
    const merged = merge(remote.data, report);
    let stats;
    try { stats = guard(remote.data, merged, report); }
    catch (e) { console.error(`[publish] 闸门拒绝: ${e.message}`); process.exit(2); }

    const content = Buffer.from(JSON.stringify(merged, null, 2) + '\n', 'utf8').toString('base64');
    const put = await fetch(API, {
      method: 'PUT', headers: h,
      body: JSON.stringify({
        message: `chore: publish verified feed (${stats.mergedEnabled} enabled / ${stats.mergedDirect} direct) [skip ci]`,
        content, sha: remote.sha, branch: BRANCH,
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
