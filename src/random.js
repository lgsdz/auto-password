/*
 * B08 纯随机密码
 *
 * 和句子密码器的区别：这个不追求可记忆，只追求强度。
 * 用 crypto.getRandomValues 取真随机（file:// 下也可用，
 * 只有 crypto.subtle 被禁用，getRandomValues 不受影响）。
 *
 * 关键点：
 *   1. 拒绝采样，避免 n % 长度 带来的偏置
 *   2. 每一类至少保证一个，否则用户关掉符号就变成纯字母
 *   3. 生成完再洗牌，避免「大写在小写前面」这种结构性泄漏
 */
(function (root) {
  'use strict';

  // 易混淆字符：l/1/I、O/0、S/5、Z/2 在小屏和手抄时会认错
  var SETS = {
    lower: { all: 'abcdefghijklmnopqrstuvwxyz', clear: 'abcdefghijkmnopqrstuvwxyz' },
    upper: { all: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', clear: 'ABCDEFGHJKLMNPQRSTUVWXYZ' },
    digit: { all: '0123456789', clear: '23456789' },
    symbol: { all: '!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~', clear: '!@#$%^&*-_=+?.' }
  };

  function rnd(n) {
    // 拒绝采样：只要落在能被 n 整除的区间里，保证均匀
    var max = Math.floor(4294967296 / n) * n;
    var a = new Uint32Array(1);
    for (var tries = 0; tries < 100; tries++) {
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a);
      else a[0] = Math.floor(Math.random() * 4294967296);
      if (a[0] < max) return a[0] % n;
    }
    return a[0] % n;   // 极端兜底
  }

  function pick(str) { return str.charAt(rnd(str.length)); }

  // inPlace: 原地洗牌，用 Fisher-Yates。洗完顺序才不泄漏「哪一段先放」
  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = rnd(i + 1);
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  // 判断一串里是否含齐所有勾选的字符类
  var TEST = { lower: /[a-z]/, upper: /[A-Z]/, digit: /[0-9]/, symbol: /[^A-Za-z0-9]/ };

  /*
   * opts: { len, lower, upper, digit, symbol, avoidAmbiguous }
   * 返回 { password, poolSize, bits, attempts }
   *
   * 不用「每类先塞一个再洗牌」——那会给数字抬高约 15% 的频率（卡方 10218 vs 正常 57），
   * 因为塞的字符不参与后续抽样。改成「整串随机，不合格就重来」，
   * 这样在「满足字符类要求」的前提下每个字符仍然均匀。
   */
  function generate(opts) {
    opts = opts || {};
    var len = Math.max(4, Math.min(128, opts.len || 20));
    var avoid = !!opts.avoidAmbiguous;

    var types = ['lower', 'upper', 'digit', 'symbol'];
    var need = [];
    var pool = '';
    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      if (!opts[t]) continue;
      var set = avoid ? SETS[t].clear : SETS[t].all;
      need.push(t);
      pool += set;
    }
    if (!pool) {
      pool = SETS.lower.all;
      need = ['lower'];
    }

    function qualifies(pw) {
      for (var k = 0; k < need.length; k++) {
        if (!TEST[need[k]].test(pw)) return false;
      }
      return true;
    }

    var pw = '', attempts = 0, maxTries = 20000;
    for (; attempts < maxTries; attempts++) {
      var chars = [];
      for (var c = 0; c < len; c++) chars.push(pick(pool));
      pw = chars.join('');
      if (!need.length || qualifies(pw)) break;
    }
    // 极端兜底：长度小又要多个字符类，连续 2 万次都没凑齐时手工补位
    if (!qualifies(pw)) {
      var fix = pw.split('');
      for (var n = 0; n < need.length && n < fix.length; n++) {
        if (!TEST[need[n]].test(fix.join(''))) {
          fix[n] = pick(avoid ? SETS[need[n]].clear : SETS[need[n]].all);
        }
      }
      shuffle(fix);
      pw = fix.join('');
    }

    var bits = len * (Math.log(pool.length) / Math.LN2);
    return { password: pw, poolSize: pool.length, bits: bits, attempts: attempts + 1 };
  }

  var api = { generate: generate, sets: SETS };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.B08random = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
