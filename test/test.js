/*
 * 测试：用 vm 沙箱加载浏览器端代码（src/*.js），验证行为与安全性
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const nodeCrypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const out = [];
const P = (...a) => out.push(a.join(''));

// ---------- 1. 沙箱加载 ----------
const sandbox = { console, Uint8Array, Uint32Array, DataView, Math, parseInt, String, Object, Array };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['src/sha256.js', 'src/dict.js', 'src/core.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
}
const B08 = sandbox.B08;

// ---------- 2. SHA-256 正确性（与 Node 内置比对） ----------
P('═══ 一、自带 SHA-256 与 Node 内置逐字节比对 ═══');
{
  let pass = 0, fail = 0;
  const samples = ['', 'a', '中', '窗前明月光', '😀', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(1000)];
  for (let i = 0; i < 300; i++) {
    let s = '';
    for (let j = 0; j < (i % 50); j++) s += String.fromCharCode(32 + ((i * 37 + j * 13) % 95));
    samples.push(s);
  }
  for (const s of samples) {
    const mine = Buffer.from(sandbox.B08sha256(sandbox.B08utf8(s))).toString('hex');
    const ref = nodeCrypto.createHash('sha256').update(s, 'utf8').digest('hex');
    if (mine === ref) pass++; else { fail++; if (fail <= 3) P(`  差异: "${s.slice(0, 10)}" 我的=${mine} 参考=${ref}`); }
  }
  P(`  ${samples.length} 组样本：通过 ${pass}，失败 ${fail}`);

  let hpass = 0, hfail = 0;
  for (let i = 0; i < 200; i++) {
    const key = 'k' + i + '密钥';
    const msg = 'm' + i + '明月光';
    const mine = Buffer.from(sandbox.B08hmac(sandbox.B08utf8(key), sandbox.B08utf8(msg))).toString('hex');
    const ref = nodeCrypto.createHmac('sha256', key).update(msg, 'utf8').digest('hex');
    if (mine === ref) hpass++; else { hfail++; if (hfail <= 3) P(`  HMAC差异 key=${key}`); }
  }
  P(`  HMAC 200 组：通过 ${hpass}，失败 ${hfail}`);
  if (fail || hfail) { P('  ✗ SHA/HMAC 有错，后面全部结论作废'); }
}
P('');

// ---------- 3. 确定性 ----------
P('═══ 二、确定性：同输入跑 5 次 ═══');
{
  const r = [];
  for (let i = 0; i < 5; i++) {
    r.push(B08.generate({ sentence: '大千世界无奇不有', seed: '我的种子2026' }).password);
  }
  P('  ' + r[0]);
  P('  5 次完全一致：' + (new Set(r).size === 1 ? '✓' : '✗ 失败'));
}
P('');

// ---------- 4. 换种子 / 换句子 / 换版本 ----------
P('═══ 三、换一个输入，结果必须全变 ═══');
{
  const base = B08.generate({ sentence: '大千世界无奇不有', seed: '种子A' }).password;
  P('  基准            种子A → ' + base);
  for (const [label, o] of [
    ['换种子          种子B', { sentence: '大千世界无奇不有', seed: '种子B' }],
    ['种子多个空格    种子A ', { sentence: '大千世界无奇不有', seed: '种子A ' }],
    ['换一个字        大千世界无奇不有→…有奇', { sentence: '大千世界无奇有奇', seed: '种子A' }],
    ['换版本          v2', { sentence: '大千世界无奇不有', seed: '种子A', version: 2 }],
    ['开 leet', { sentence: '大千世界无奇不有', seed: '种子A', leet: true }],
    ['加 6 位尾巴', { sentence: '大千世界无奇不有', seed: '种子A', tail: 6 }],
  ]) {
    const r = B08.generate(o);
    P('  ' + label.padEnd(34, ' ') + ' → ' + r.password + `  (${r.entropyBits.toFixed(1)} bit)`);
  }
}
P('');

// ---------- 5. 用户的两个例子 ----------
P('═══ 四、你举的两句话 ═══');
{
  const cases = [
    ['大千世界无奇不有', '种子'],
    ['床前明月光疑是地上霜', '种子'],
    ['文明有礼守望相助', '种子'],
    ['我今天心情不错', '种子'],
    ['锄禾日当午汗滴禾下土谁知盘中餐粒粒皆辛苦', '种子'],
  ];
  for (const [s, seed] of cases) {
    const r = B08.generate({ sentence: s, seed });
    P(`《${s}》${s.length}字`);
    P(`  密码 ${r.password}  (${r.length}位, ${r.entropyBits.toFixed(1)} bit)`);
    P(`  拆解 ${r.tokens.map(t => t.text + '[' + t.src + ']').join(' ')}`);
    if (r.warnings.length) P(`  ⚠ ${r.warnings.join('；')}`);
  }
}
P('');

// ---------- 6. 熵随字数的变化 ----------
P('═══ 五、句子越长，熵越高（关键指标）═══');
{
  const poems = [
    '明月光',
    '窗前明月光',
    '床前明月光疑是地上霜',
    '锄禾日当午汗滴禾下土',
    '锄禾日当午汗滴禾下土谁知盘中餐粒粒皆辛苦',
    '红军不怕远征难万水千山只等闲五岭逶迤腾细浪乌蒙磅礴走泥丸',
  ];
  for (const s of poems) {
    try {
      const r = B08.generate({ sentence: s, seed: 'x' });
      P(`  ${String(s.length).padStart(2)} 字 → ${r.password.length} 位密码, ${r.entropyBits.toFixed(1)} bit  ${r.password}`);
    } catch (e) {
      P(`  ${String(s.length).padStart(2)} 字 → 拒绝：${e.message}`);
    }
  }
}
P('');

// ---------- 7. 碰撞暴测：同句不同种子 ----------
P('═══ 六、同一句话的密码空间（穷举 2 万个种子）═══');
{
  const N = 20000;
  const seen = new Set();
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    seen.add(B08.generate({ sentence: '大千世界无奇不有', seed: 'k' + i }).password);
  }
  const ms = Date.now() - t0;
  const dup = N - seen.size;
  const M = dup > 0 ? (N * N) / (2 * dup) : Infinity;
  P(`  ${N} 次生成，用时 ${ms}ms（${(N / ms * 1000).toFixed(0)} 个/秒）`);
  P(`  不同密码 ${seen.size}，重复 ${dup}`);
  P(`  反推空间 ≈ ${M === Infinity ? '>本次样本量' : M.toExponential(2)}`);
}
P('');

// ---------- 8. 字符类覆盖 ----------
P('═══ 七、1000 个样本的字符类覆盖 ═══');
{
  let up = 0, lo = 0, di = 0, sy = 0, lenSum = 0;
  const lenHist = {};
  for (let i = 0; i < 1000; i++) {
    const r = B08.generate({ sentence: '大千世界无奇不有', seed: 'sample' + i });
    const p = r.password;
    if (/[A-Z]/.test(p)) up++;
    if (/[a-z]/.test(p)) lo++;
    if (/[0-9]/.test(p)) di++;
    if (/[^A-Za-z0-9]/.test(p)) sy++;
    lenSum += p.length;
    lenHist[p.length] = (lenHist[p.length] || 0) + 1;
  }
  P(`  含大写 ${up}/1000  含小写 ${lo}/1000  含数字 ${di}/1000  含符号 ${sy}/1000`);
  P(`  平均长度 ${(lenSum / 1000).toFixed(1)}  长度分布 ${JSON.stringify(lenHist)}`);
}
P('');

// ---------- 9. 异常输入 ----------
P('═══ 八、边界输入 ═══');
{
  const tests = [
    ['空种子', { sentence: '大千世界', seed: '' }],
    ['纯空格种子', { sentence: '大千世界', seed: '   ' }],
    ['空句子', { sentence: '', seed: 'x' }],
    ['只有标点', { sentence: '，，。', seed: 'x' }],
    ['生僻字', { sentence: '龘燚囧', seed: 'x' }],
    ['超长句子(73字)', { sentence: '红军不怕远征难万水千山只等闲五岭逶迤腾细浪乌蒙磅礴走泥丸金沙水拍云崖暖大渡桥横铁索寒更喜岷山千里雪三军过后尽开颜', seed: 'x' }],
  ];
  for (const [name, o] of tests) {
    try {
      const r = B08.generate(o);
      P(`  ${name}: ${r.password} (${r.length}位) ${r.warnings.length ? '⚠' + r.warnings[0] : ''}`);
    } catch (e) {
      P(`  ${name}: 拒绝 -> ${e.message}`);
    }
  }
}

fs.writeFileSync(path.join(__dirname, 'test.out'), out.join('\n'), 'utf8');
console.log('done');
