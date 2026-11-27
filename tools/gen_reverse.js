/*
 * 构建期工具：从 dict_lex.txt 反向生成「英文词 -> 汉字」表
 *
 * 为什么要反查：英文里的「月」只有 moon / MOON / m00n 三条路，
 * 而汉字「月」的候选池是 moon/MOON/m00n/yue/y/4，多一倍熵。
 * 英文单词先反查成汉字，再走汉字的候选池，强度就上来了。
 *
 * 两道过滤，缺一不可：
 *   1. 只收「该英文词是这个汉字的第一释义」
 *      —— 否则 big 会映射到 洪/桓/京/拇/硕/涛/伟，一半是生僻字
 *   2. 汉字必须在 GB2312 一级字表（拼音表前 3755 行）
 *      —— 否则 water 会映射到 菱/芰/蕹/淦/戽/罱/笕，全是没人认得的字
 *
 * 产出：reverse_lex.txt   每行  词:汉字1汉字2
 */
const fs = require('fs');
const path = require('path');

const SRC = __dirname;
const lexLines = fs.readFileSync(path.join(SRC, 'dict_lex.txt'), 'utf8').split('\n');
const pyLines = fs.readFileSync(path.join(SRC, 'pinyin_data.txt'), 'utf8').split('\n').filter(Boolean);

// 一级汉字：拼音表前 3755 行（GB2312 一级字库，按拼音排序）
const common = new Set();
for (let i = 0; i < Math.min(3755, pyLines.length); i++) {
  common.add(pyLines[i].split(':')[0]);
}

const rev = new Map();
for (const l of lexLines) {
  const i = l.indexOf(':');
  if (i <= 0) continue;
  const ch = l.slice(0, i);
  if (!common.has(ch)) continue;          // 过滤 2
  const words = l.slice(i + 1).split(',');
  const first = words[0];
  if (!first) continue;                   // 过滤 1
  if (!rev.has(first)) rev.set(first, []);
  const arr = rev.get(first);
  if (arr.indexOf(ch) < 0) arr.push(ch);
}

const out = [];
for (const [w, arr] of rev) out.push(w + ':' + arr.join(''));
const txt = out.join('\n');

fs.writeFileSync(path.join(SRC, 'reverse_lex.txt'), txt, 'utf8');

const stat = {
  words: rev.size,
  pairs: [...rev.values()].reduce((a, b) => a + b.length, 0),
  kb: (Buffer.byteLength(txt) / 1024).toFixed(1),
  singleMapping: [...rev.values()].filter((a) => a.length === 1).length,
  multiMapping: [...rev.values()].filter((a) => a.length > 1).length,
};
fs.writeFileSync(path.join(SRC, 'reverse_stats.json'), JSON.stringify(stat, null, 2), 'utf8');
console.log(JSON.stringify(stat));
