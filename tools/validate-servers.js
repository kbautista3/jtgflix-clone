'use strict';
// 校验 data/servers.json 结构；失败退出码 1（CI 闸门）
// 用法: node tools/validate-servers.js
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'servers.json');
const MIN = Number(process.env.MIN_SERVERS || 3);

function fail(msg) { console.error('FAIL:', msg); process.exit(1); }

let data;
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
catch (e) { fail('servers.json 不是合法 JSON: ' + e.message); }

const sources = data.sources;
if (!Array.isArray(sources)) fail('sources 不是数组');
if (sources.length < MIN) fail(`源数量 ${sources.length} < 最小 ${MIN}`);

const ids = new Set();
const sample = (tpl) => tpl.replace(/\{id\}/g, '550').replace(/\{s\}/g, '1').replace(/\{e\}/g, '1');
for (const [i, s] of sources.entries()) {
  const at = `sources[${i}](${s && s.id})`;
  if (!s || typeof s !== 'object') fail(at + ' 不是对象');
  if (!/^[a-z0-9_-]{2,32}$/.test(String(s.id || ''))) fail(at + ' id 非法');
  if (ids.has(s.id)) fail(at + ' id 重复');
  ids.add(s.id);
  if (!s.name) fail(at + ' 缺 name');
  for (const k of ['movie', 'tv']) {
    if (typeof s[k] !== 'string' || !/^https:\/\//.test(s[k])) fail(at + ` ${k} 必须是 https 字符串`);
  }
  if (!/\{id\}/.test(s.movie)) fail(at + ' movie 缺 {id}');
  if (!/\{id\}/.test(s.tv) || !/\{s\}/.test(s.tv) || !/\{e\}/.test(s.tv)) fail(at + ' tv 缺 {id}/{s}/{e}');
  for (const k of ['movie', 'tv']) {
    try { new URL(sample(s[k])); } catch { fail(at + ` ${k} 渲染后不是合法 URL`); }
  }
}

console.log(`OK: ${sources.length} 个源，id 唯一，movie/tv 模板与占位符合法`);
