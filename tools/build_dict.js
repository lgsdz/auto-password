/*
 * 构建期工具：把 pinyin_data.txt + dict_lex.txt 合并成 src/dict.js
 * 运行期不依赖任何外部文件，dict.js 直接内嵌进 index.html
 */
const fs = require('fs');
const path = require('path');

const SRC = __dirname;
const pinyin = fs.readFileSync(path.join(SRC, 'pinyin_data.txt'), 'utf8').trim();
const lex = fs.readFileSync(path.join(SRC, 'dict_lex.txt'), 'utf8').trim();
// 反向表可能不存在（老工作副本），有就带上
const revPath = path.join(SRC, 'reverse_lex.txt');
const rev = fs.existsSync(revPath) ? fs.readFileSync(revPath, 'utf8').trim() : '';

const lines = [];
lines.push('/* 自动生成，勿手改。来源：GB2312 6763 字 + CC-CEDICT（MIT） */');
lines.push('window.B08_PINYIN = ' + JSON.stringify(pinyin) + ';');
lines.push('window.B08_LEX = ' + JSON.stringify(lex) + ';');
if (rev) lines.push('window.B08_REV = ' + JSON.stringify(rev) + ';');

const out = lines.join('\n');
const dst = path.join(SRC, '..', 'src', 'dict.js');
fs.writeFileSync(dst, out, 'utf8');

const stat = {
  pinyinChars: pinyin.split('\n').length,
  lexChars: lex.split('\n').length,
  revWords: rev ? rev.split('\n').length : 0,
  pinyinKB: (Buffer.byteLength(pinyin) / 1024).toFixed(1),
  lexKB: (Buffer.byteLength(lex) / 1024).toFixed(1),
  revKB: (Buffer.byteLength(rev) / 1024).toFixed(1),
  totalKB: (Buffer.byteLength(out) / 1024).toFixed(1),
  dst,
};
fs.writeFileSync(path.join(SRC, 'build_dict_stats.json'), JSON.stringify(stat, null, 2), 'utf8');
console.log(JSON.stringify(stat));
