'use strict';
// 发布前预检：显示闸门当前状态，不写任何东西。
// 用法: node tools/gate-status.js [N]   (N 默认读 MIN_CONSECUTIVE 或 2)
const OWNER = process.env.SYNC_OWNER || 'kbautista3';
const REPO = process.env.SYNC_REPO || 'jtgflix-clone';
const BRANCH = process.env.SYNC_BRANCH || 'main';
const N = Number(process.argv[2] || process.env.MIN_CONSECUTIVE || 2);
const BASE = `https://api.github.com/repos/${OWNER}/${REPO}/contents`;
const RAW = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${BRANCH}`;

function reportPasses(report, directIds) {
  const byId = new Map((report.results || []).map(r => [r.id, r]));
  const failed = [];
  for (const id of directIds) {
    const r = byId.get(id);
    const plays = (r && r.playsOn) || [];
    if (!r || !r.verified || !plays.includes('movie') || !plays.includes('tv')) failed.push(id);
  }
  return { ok: failed.length === 0, failed };
}
async function j(u) { const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }

(async () => {
  const feed = await j(`${BASE}/data/servers.json?ref=${BRANCH}`);
  const feedData = JSON.parse(Buffer.from(feed.content || '', 'base64').toString('utf8'));
  const directIds = (feedData.sources || []).filter(s => s.enabled && s.direct_stream).map(s => s.id);
  console.log(`远端直连源: ${directIds.length} 个 | 闸门要求: 连续 ${N} 份报告全过\n`);

  let list;
  try { list = await j(`${BASE}/data/reports?ref=${BRANCH}`); }
  catch (e) { console.log('报告目录读取失败:', e.message); process.exit(3); }
  const names = list.filter(x => x.type === 'file' && /^local-verify-.*\.json$/.test(x.name))
                    .map(x => x.name).sort().reverse().slice(0, N);

  if (names.length < N) {
    console.log(`报告不足: 现有 ${names.length} 份，需要 ${N} 份。`);
    console.log(`→ 等定时任务再跑几次（每 12h），或手动运行 local-refresh.cmd`);
    process.exit(2);
  }

  let allPass = true;
  for (const name of names) {
    const rep = await j(`${RAW}/data/reports/${name}`);
    const res = reportPasses(rep, directIds);
    const tag = res.ok ? 'PASS' : 'FAIL';
    console.log(`[${tag}] ${name}`);
    if (!res.ok) { allPass = false; console.log(`       未通过: ${res.failed.join(', ')}`); }
  }
  console.log('');
  if (allPass) {
    console.log(`闸门通过：连续 ${N} 份报告全部覆盖 ${directIds.length} 个直连源。`);
    console.log('→ 可以发布，运行 publish.cmd');
  } else {
    console.log('闸门未通过：存在未过的直连源，发布会被拒绝。');
    console.log('→ 可接受当前线上 feed 不动，或排查上述源后等下一份报告。');
    process.exit(2);
  }
})();
