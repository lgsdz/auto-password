// 一次性工具：用 pinyin-pro 生成 GB2312 汉字拼音表（产品本身不依赖 pinyin-pro）
// 用法：npm i pinyin-pro && node tools/gen_pinyin.js
const fs = require('fs');
const path = require('path');
const { pinyin } = require('pinyin-pro');
const OUT_DIR = __dirname;

const td = new TextDecoder('gbk');
const chars = [];
for (let hi = 0xb0; hi <= 0xf7; hi++) {
  for (let lo = 0xa1; lo <= 0xfe; lo++) {
    const ch = td.decode(Buffer.from([hi, lo]));
    if (ch.length === 1 && ch >= '\u4e00' && ch <= '\u9fff') chars.push(ch);
  }
}

const lines = [];
const seen = new Set();
const fallbackUsed = [];
for (const ch of chars) {
  if (seen.has(ch)) continue;
  seen.add(ch);
  // 注意：轻声字（的/们/着/吗/呢）pinyin-pro 有时不返回声调数字，
  // 必须回退到无声调再补 5，否则这些最高频的字会整批丢失。
  let toned = pinyin(ch, { toneType: 'num', type: 'array', v: true, nonZh: 'removed' })[0];
  if (!toned || !/^[a-z]+[1-5]$/.test(toned)) {
    const plain = pinyin(ch, { toneType: 'none', type: 'array', v: true, nonZh: 'removed' })[0]
      || pinyin(ch, { toneType: 'none', type: 'array', v: true })[0];
    if (plain && /^[a-z]+$/.test(plain)) {
      toned = plain + '5';
      fallbackUsed.push(ch + '->' + toned);
    }
  }
  if (!toned || !/^[a-z]+[1-5]$/.test(toned)) continue;
  lines.push(ch + ':' + toned);
}

fs.writeFileSync(path.join(OUT_DIR, 'pinyin_data.txt'), lines.join('\n'), 'utf8');
const stats = {
  total: chars.length,
  uniq: seen.size,
  kept: lines.length,
  fallbackCount: fallbackUsed.length,
  fallbackSample: fallbackUsed.slice(0, 20),
  bytes: Buffer.byteLength(lines.join('\n'), 'utf8'),
  sample: lines.slice(0, 8),
};
fs.writeFileSync(path.join(OUT_DIR, 'pinyin_stats.json'), JSON.stringify(stats, null, 2), 'utf8');
