'use strict';
// 本地验证完成后，把 data/servers.json 通过 GitHub API 推回仓库。
// 需要 GITHUB_TOKEN（contents:write）。可放环境变量或 .env.local。
// 用法: node tools/push-servers.js
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'servers.json');
const OWNER = process.env.SYNC_OWNER || 'kbautista3';
const REPO = process.env.SYNC_REPO || 'jtgflix-clone';
const BRANCH = process.env.SYNC_BRANCH || 'main';

function loadToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8');
    const m = env.match(/^\s*GITHUB_TOKEN\s*=\s*(.+)$/m);
    if (m) return m[1].trim().replace(/^["']|["']$/g, '');
  } catch {}
  return '';
}


// ANTI-STALE-GUARD-v1
// Refuse to overwrite the remote feed with a stale local copy. This repo's CI
// runs CLOUD_MODE=1 (never writes servers.json), so an authoritative update can
// only come from a residential/local verification. If the local file is missing
// sources or direct_stream flags that the remote has, someone forgot to run
// `sync:github` first — abort instead of silently reverting the feed.
async function assertNotStale(content, data, headers, api, BRANCH) {
  const gr = await fetch(`${api}?ref=${BRANCH}`, { headers });
  if (!gr.ok) return; // GET failure already reported by caller path
  const remote = await gr.json();
  const remoteText = Buffer.from(remote.content || '', 'base64').toString('utf8');
  let rf;
  try { rf = JSON.parse(remoteText); } catch { return; }
  const localById = new Map((data.sources || []).map(s => [s.id, s]));
  const missing = (rf.sources || []).filter(rs => !localById.has(rs.id)).map(rs => rs.id);
  const lostDirect = (rf.sources || [])
    .filter(rs => rs.direct_stream && localById.get(rs.id) && !localById.get(rs.id).direct_stream)
    .map(rs => rs.id);
  if (missing.length || lostDirect.length) {
    console.error('[push] 本地清单落后于远端，拒绝覆盖（先跑 npm run sync:github）');
    if (missing.length) console.error('  remote 有而 local 缺:', missing.join(', '));
    if (lostDirect.length) console.error('  remote 直连标记在 local 丢失:', lostDirect.join(', '));
    process.exit(2);
  }
}

(async () => {
  const token = loadToken();
  if (!token) {
    console.error('[push] 缺少 GITHUB_TOKEN（在 .env.local 加一行 GITHUB_TOKEN=ghp_xxx，需 contents:write）');
    process.exit(1);
  }
  if (!fs.existsSync(FILE)) {
    console.error('[push] data/servers.json 不存在');
    process.exit(1);
  }
  const content = fs.readFileSync(FILE, 'utf8');
  const data = JSON.parse(content);
  if (!Array.isArray(data.sources) || data.sources.length < 3) {
    console.error('[push] servers.json 源数量异常，拒绝推送');
    process.exit(1);
  }
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  const api = `https://api.github.com/repos/${OWNER}/${REPO}/contents/data/servers.json`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'jtgflix-local-push',
    'Content-Type': 'application/json',
  };

  const getRes = await fetch(`${api}?ref=${BRANCH}`, { headers });
  if (!getRes.ok) {
    console.error(`[push] 读取远端失败: HTTP ${getRes.status}`);
    process.exit(1);
  }
  const remote = await getRes.json();
  const remoteText = Buffer.from(remote.content || '', 'base64').toString('utf8');
  await assertNotStale(content, data, headers, api, BRANCH);
  if (remoteText.trim() === content.trim()) {
    console.log('[push] 远端已是同一版本，无需推送');
    return;
  }

  const enabled = data.sources.filter((s) => s.enabled !== false).length;
  const putRes = await fetch(api, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `chore: local verify update (${enabled} enabled) [skip ci]`,
      content: b64,
      sha: remote.sha,
      branch: BRANCH,
    }),
  });
  if (!putRes.ok) {
    const t = await putRes.text();
    console.error(`[push] 推送失败: HTTP ${putRes.status} ${t.slice(0, 200)}`);
    process.exit(1);
  }
  const out = await putRes.json();
  console.log(`[push] 已推送: ${data.sources.length} 源 / ${enabled} 启用，commit ${out.commit && out.commit.sha ? out.commit.sha.slice(0, 7) : '?'}`);
})();
