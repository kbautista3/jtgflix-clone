'use strict';
// P0: 只推送"本地验证报告"到 GitHub，绝不再推送 servers.json。
//
// 职责边界（与 publish-servers.js 配对）：
//   - 本脚本: local-verify-report.json -> data/reports/<name>.json（只追加，不覆盖生产数据）
//   - publish-servers.js: 报告 -> 合并进 data/servers.json（唯一的生产写入口）
//   - 本地再_VALIDATE: 推送后远端报告带 sha，可追溯、可对账
//
// 需要 GITHUB_TOKEN（contents:write）。用法：
//   node tools/push-servers.js
//   REPORT=path.json NAME=my-run node tools/push-servers.js
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const REPORT = process.env.REPORT || path.join(ROOT, 'data', 'local-verify-report.json');
const NAME = (process.env.NAME || path.basename(REPORT, '.json')).replace(/[^a-zA-Z0-9_.-]/g, '_');
const REMOTE_DIR = 'data/reports';
const REMOTE_PATH = `${REMOTE_DIR}/${NAME}.json`;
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

(async () => {
  const token = loadToken();
  if (!token) { console.error('[push-report] 缺少 GITHUB_TOKEN'); process.exit(1); }
  if (!fs.existsSync(REPORT)) { console.error(`[push-report] 报告不存在: ${REPORT}`); process.exit(1); }

  const raw = fs.readFileSync(REPORT, 'utf8');
  let report;
  try { report = JSON.parse(raw); }
  catch (e) { console.error(`[push-report] 报告不是合法 JSON: ${e.message}`); process.exit(1); }
  if (!report.results || !Array.isArray(report.results)) {
    console.error('[push-report] 报告缺 results 数组，拒绝推送'); process.exit(1);
  }

  // egress MUST come from the verifier's own browser (the path that actually
  // tested playback). Node fetch here ignores the system proxy and would stamp
  // a misleading CN IP, so never overwrite a report that already carries egress.
  let egress = report.egress || null;
  if (!egress) {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 6000);
      const r = await fetch('https://ipinfo.io/json', { signal: c.signal });
      if (r.ok) { const j = await r.json(); egress = { ip: j.ip, city: j.city, country: j.country, org: j.org, measuredBy: 'push-script-fetch-no-proxy' }; }
      clearTimeout(t);
    } catch {}
  }
  const stamped = { ...report, pushedAt: new Date().toISOString(), egress, source: 'local-verification' };
  const content = Buffer.from(JSON.stringify(stamped, null, 2) + '\n', 'utf8').toString('base64');

  const api = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${REMOTE_PATH}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'jtgflix-push-report',
    'Content-Type': 'application/json',
  };

  // 报告是只追加的：若同名已存在且有内容，默认拒绝覆盖（除非 ALLOW_OVERWRITE=1）。
  const getRes = await fetch(`${api}?ref=${BRANCH}`, { headers });
  let existingSha = null;
  if (getRes.ok) {
    const j = await getRes.json();
    existingSha = j.sha;
    if (process.env.ALLOW_OVERWRITE !== '1') {
      console.error(`[push-report] 远端报告 ${REMOTE_PATH} 已存在，拒绝覆盖（换 NAME 或 ALLOW_OVERWRITE=1）`);
      process.exit(3);
    }
  } else if (getRes.status !== 404) {
    console.error(`[push-report] 检查远端失败: HTTP ${getRes.status}`); process.exit(1);
  }

  const body = { message: `chore: local verify report ${NAME} [skip ci]`, content, branch: BRANCH };
  if (existingSha) body.sha = existingSha;
  const putRes = await fetch(api, { method: 'PUT', headers, body: JSON.stringify(body) });
  if (!putRes.ok) {
    const t = await putRes.text();
    console.error(`[push-report] 推送失败 HTTP ${putRes.status}: ${t.slice(0, 200)}`); process.exit(1);
  }
  const out = await putRes.json();
  console.log(`[push-report] 已推送报告 ${REMOTE_PATH}${egress ? ` (egress ${egress.ip} ${egress.country})` : ''}, commit ${out.commit && out.commit.sha ? out.commit.sha.slice(0,7) : '?'}`);
})();
