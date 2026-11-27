/*
 * 构建期工具：从 CC-CEDICT 提取「汉字 -> 英文候选」词表
 * 依赖：npm i cc-cedict  （数据本身是社区维护的开源词典，MIT）
 * 产出：dict_lex.txt   每行  字:词1,词2,词3
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { default: cedict } = await import('cc-cedict');

const pinyinLines = fs.readFileSync(path.join(HERE, 'pinyin_data.txt'), 'utf8').split('\n').filter(Boolean);
const chars = pinyinLines.map((l) => l.split(':')[0]);
const pinyinOf = new Map(pinyinLines.map((l) => {
  const i = l.indexOf(':');
  return [l.slice(0, i), l.slice(i + 1).replace(/[1-5]$/, '')];
}));

const SKIP_LINE = /^(surname |see |variant of |used in |old variant|archaic |classifier|CL:|also written|abbr\.|Taiwan pr\.|\(same as|erhua)/i;
const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'and', 'or', 'for',
  'with', 'by', 'as', 'is', 'it', 'be', 'that', 'this', 'one', 'used', 'esp', 'etc',
  // 语法术语，不是实义翻译
  'linking', 'structural', 'particle', 'classifier', 'bound', 'suffix', 'prefix', 'interjection',
  // 序数词：只在“某某朝第几代皇帝”这类传里出现，不是字的本义。
  // 反例：「明」的朝代条目里有 “fourth of the legendary Flame Emperors”，
  // 结果「明」的第一释义变成 fourth，生成密码就成了 fourth。
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
  'eighth', 'ninth', 'tenth', 'dynasty', 'emperor', 'legendary']);

function cleanDefs(defs, selfPinyin) {
  const words = [];
  for (const raw of defs) {
    if (SKIP_LINE.test(raw)) continue;
    // 分号/逗号拆分，但先把括号内容（词性标注、方言注）整段抹掉
    const parts = raw.replace(/\([^)]*\)/g, ' ').split(/[;,]/);
    for (let p of parts) {
      p = p.trim();
      // 全大写缩写（BC/Kangxi/CL）是专有名词或注记，不要
      if (/^[A-Z][A-Z0-9]/.test(p)) continue;
      p = p.toLowerCase();
      p = p.replace(/^to\s+/, '').replace(/^(a|an|the)\s+/, '');
      const w = p.split(/[\s\-]+/)[0];
      if (!/^[a-z]{2,8}$/.test(w)) continue;
      if (STOP.has(w)) continue;
      // 把汉字本身的拼音当成“英文”（明->ming）是错的，排除
      if (selfPinyin && w === selfPinyin) continue;
      if (!words.includes(w)) words.push(w);
      if (words.length >= 3) return words;
    }
  }
  // 不排序：CC-CEDICT 把最常用的释义放最前面，这个顺序比“短词优先”可靠
  return words;
}

const lines = [];
const stats = { queried: 0, withLex: 0, noEntry: 0, emptyLex: 0, maxWords: 0 };
const t0 = Date.now();

for (const ch of chars) {
  stats.queried++;
  let entries;
  try {
    entries = cedict.getBySimplified(ch, null, { asObject: false, allowVariants: false });
  } catch (e) {
    stats.noEntry++;
    continue;
  }
  if (!entries || !entries.length) { stats.noEntry++; continue; }
  // 只取小写拼音的条目。CC-CEDICT 里大写拼音开头的是专有名词条目
  // （明 → Ming2 = 明朝，相 → Xiang1 = 姓向），它们的释义是朝代史/人名，
  // 不是这个字的本义。不筛掉的话，「明」会变成 fourth（明朝溯源的第四位炎帝）。
  const defs = [];
  for (const e of entries) {
    if (/^[A-Z]/.test(e.pinyin || '')) continue;
    for (const d of (e.english || [])) defs.push(d);
  }
  const words = cleanDefs(defs, pinyinOf.get(ch));
  if (!words.length) { stats.emptyLex++; continue; }
  stats.withLex++;
  if (words.length > stats.maxWords) stats.maxWords = words.length;
  lines.push(ch + ':' + words.join(','));
}

fs.writeFileSync(path.join(HERE, 'dict_lex.txt'), lines.join('\n'), 'utf8');
stats.ms = Date.now() - t0;
stats.bytes = Buffer.byteLength(lines.join('\n'), 'utf8');
stats.coverage = (stats.withLex / stats.queried * 100).toFixed(1) + '%';
fs.writeFileSync(path.join(HERE, 'dict_lex_stats.json'), JSON.stringify(stats, null, 2), 'utf8');
