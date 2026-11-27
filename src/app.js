/* 界面逻辑：只负责把输入喂给 core.js，把结果画出来 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var elSentence = $('sentence');
  var elSeed = $('seed');
  var elLen = $('len');
  var elLenVal = $('lenVal');
  var elVersion = $('version');
  var elLeet = $('leet');
  var elTail = $('tail');
  var elPw = $('pw');
  var elMeta = $('meta');
  var elTokens = $('tokens');
  var elMsgs = $('msgs');
  var btnCopy = $('copy');
  var btnAgain = $('again');

  var lastPw = '';
  var timer = null;

  // 上一次的输入指纹，用于记住用户填过什么（只存在本机 localStorage）
  var LS_KEY = 'b08_password_last';

  function loadLast() {
    try {
      var s = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      if (s.sentence) elSentence.value = s.sentence;
      if (typeof s.len === 'number') { elLen.value = s.len; }
      if (s.version) elVersion.value = s.version;
      // 用 typeof 判断：没存过就保留 HTML 里的默认值，
      // 存过 false 就真的关掉，不能因为 if (s.leet) 把它忽略
      if (typeof s.leet === 'boolean') elLeet.checked = s.leet;
      if (typeof s.tail === 'boolean') elTail.checked = s.tail;
      // 种子故意不保存到 localStorage：它是唯一的秘密
    } catch (e) { /* localStorage 在 file:// 下可能不可用，忽略 */ }
  }

  function saveLast() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        sentence: elSentence.value,
        len: parseInt(elLen.value, 10),
        version: elVersion.value,
        leet: elLeet.checked,
        tail: elTail.checked
      }));
    } catch (e) { /* ignore */ }
  }

  // 统一用 DOM 构造，不拼 HTML 字符串，从根源上避免注入
  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }

  // 给密码上色：数字蓝、符号粉、大写黄，方便一眼看清字符类
  function paint(pw, container) {
    container.textContent = '';
    for (var i = 0; i < pw.length; i++) {
      var c = pw.charAt(i);
      var cls = '';
      if (/[0-9]/.test(c)) cls = 'd';
      else if (/[^A-Za-z0-9]/.test(c)) cls = 's';
      else if (/[A-Z]/.test(c)) cls = 'u';
      container.appendChild(cls ? mk('span', cls, c) : document.createTextNode(c));
    }
  }

  function placeholder(text, color) {
    elPw.textContent = '';
    var s = mk('span', null, text);
    s.style.fontFamily = 'inherit';
    s.style.fontSize = '16px';
    if (color) s.style.color = color;
    else s.style.color = 'var(--dim)';
    elPw.appendChild(s);
  }

  function renderMeta(r) {
    // 实际强度 = min(密码本身的组合空间, 种子的熵)。
    // 两段分开显示，用户才看得见瓶颈在哪一段。
    var pwBits = r.entropyBits;
    var seedBits = r.seedBits;
    var eff = r.effectiveBits;
    var level = eff >= 60 ? 'ok' : (eff >= 40 ? '' : 'bad');
    var use = eff >= 60 ? '可护邮箱' : (eff >= 40 ? '中等账户' : '只够小号');
    var rows = [
      [r.length + ' 位', ''],
      ['密码 ≤' + pwBits.toFixed(0) + ' bit', pwBits >= 40 ? 'ok' : 'bad'],
      ['种子 ≈' + seedBits + ' bit', seedBits >= 60 ? 'ok' : (seedBits >= 40 ? '' : 'bad')],
      ['实际 ≤' + eff.toFixed(0) + ' bit · ' + use, level],
      ['大写', r.hasUpper ? 'ok' : 'bad'],
      ['小写', r.hasLower ? 'ok' : 'bad'],
      ['数字', r.hasDigit ? 'ok' : 'bad'],
      ['符号', r.hasSymbol ? 'ok' : 'bad']
    ];
    elMeta.textContent = '';
    for (var i = 0; i < rows.length; i++) {
      elMeta.appendChild(mk('span', 'tag ' + rows[i][1], rows[i][0]));
    }
  }

  function renderTokens(tokens) {
    elTokens.textContent = '';
    if (!tokens.length) {
      var empty = mk('span', null, '—');
      empty.style.color = 'var(--dim)';
      empty.style.fontSize = '13px';
      elTokens.appendChild(empty);
      return;
    }
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      var chip = mk('span', 'tok', t.text);
      chip.appendChild(mk('i', null, (t.ch ? t.ch + '·' : '') + t.src));
      elTokens.appendChild(chip);
    }
  }

  function renderMsgs(list) {
    elMsgs.textContent = '';
    for (var i = 0; i < list.length; i++) {
      elMsgs.appendChild(mk('div', 'msg', list[i]));
    }
  }

  function clearOutput() {
    elMeta.textContent = '';
    elTokens.textContent = '';
    elMsgs.textContent = '';
    lastPw = '';
  }

  function run() {
    var sentence = elSentence.value;
    var seed = elSeed.value;
    elLenVal.textContent = elLen.value;

    if (!sentence.trim()) {
      placeholder('先填一句记忆句');
      clearOutput();
      return;
    }
    if (!seed) {
      placeholder('再填一个只有你知道的种子');
      clearOutput();
      return;
    }

    var r;
    try {
      r = window.B08.generate({
        sentence: sentence,
        seed: seed,
        version: parseInt(elVersion.value, 10),
        targetLen: parseInt(elLen.value, 10),
        leet: elLeet.checked,
        tail: elTail.checked ? 6 : 0
      });
    } catch (e) {
      placeholder(e.message, 'var(--err)');
      clearOutput();
      return;
    }

    lastPw = r.password;
    paint(r.password, elPw);
    renderMeta(r);
    // 分数插到 meta 行最前面：后面还跟着位数、熵、种子、字符类等 8 个标签，
    // 排在末尾容易被挤到换行处看不见
    var st = scoreTagBits(r.entropyBits);
    if (st) elMeta.insertBefore(st, elMeta.firstChild);
    renderTokens(r.tokens);
    renderMsgs(r.warnings);
    saveLast();
  }

  function debounce() {
    clearTimeout(timer);
    timer = setTimeout(run, 220);
  }

  // ---------- 复制 ----------
  function copyText(text) {
    // 优先用 Clipboard API；file:// 下它常常不可用，退回 execCommand
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error('复制失败，请长按密码手动复制'));
    });
  }

  btnCopy.addEventListener('click', function () {
    if (!lastPw) return;
    copyText(lastPw).then(function () {
      btnCopy.textContent = '已复制';
      setTimeout(function () { btnCopy.textContent = '复制'; }, 1200);
    }).catch(function (e) {
      btnCopy.textContent = '请长按密码';
      setTimeout(function () { btnCopy.textContent = '复制'; }, 1800);
    });
  });

  // ---------- 换一版 ----------
  // 不是「重算一次」：同输入重算必然得到同一个密码，没有意义。
  // 这里改的是版本号，版本号进 context，所以结果确定、可复现、可逆。
  btnAgain.addEventListener('click', function () {
    var v = parseInt(elVersion.value, 10);
    var next = v >= 4 ? 1 : v + 1;
    elVersion.value = String(next);
    run();
    btnAgain.textContent = '已切到 v' + next;
    setTimeout(function () { btnAgain.textContent = '换一版'; }, 1200);
  });

  [elSentence, elSeed].forEach(function (el) {
    el.addEventListener('input', debounce);
  });
  [elVersion, elLeet, elTail].forEach(function (el) {
    el.addEventListener('change', run);
  });
  elLen.addEventListener('input', function () {
    elLenVal.textContent = elLen.value;
    debounce();
  });

  // ============================================================
  // 模式切换
  // ============================================================
  var tabBtns = document.querySelectorAll('.tabs button');
  var panels = { sentence: $('tab-sentence'), random: $('tab-random'), check: $('tab-check') };

  Array.prototype.forEach.call(tabBtns, function (b) {
    b.addEventListener('click', function () {
      var name = b.getAttribute('data-tab');
      Array.prototype.forEach.call(tabBtns, function (x) {
        x.classList.toggle('on', x === b);
      });
      for (var k in panels) {
        if (Object.prototype.hasOwnProperty.call(panels, k)) panels[k].hidden = (k !== name);
      }
      if (name === 'random' && !lastRandom) regenRandom();
      if (name === 'check') { try { $('chkpw').focus(); } catch (e) { /* ignore */ } }
    });
  });

  // ============================================================
  // 纯随机密码
  // ============================================================
  var elRlen = $('rlen'), elRlenVal = $('rlenVal');
  var elRlow = $('rlow'), elRup = $('rup'), elRdig = $('rdig'), elRsym = $('rsym'), elRclear = $('rclear');
  var elRpw = $('rpw'), elRmeta = $('rmeta');
  var btnRgen = $('rgen'), btnRcopy = $('rcopy');
  var lastRandom = '';

  function regenRandom() {
    if (!window.B08random) return;
    var opts = {
      len: parseInt(elRlen.value, 10),
      lower: elRlow.checked,
      upper: elRup.checked,
      digit: elRdig.checked,
      symbol: elRsym.checked,
      avoidAmbiguous: elRclear.checked
    };
    // 四个全关掉就没字符可用了，强制把小写打开
    if (!opts.lower && !opts.upper && !opts.digit && !opts.symbol) {
      elRlow.checked = true;
      opts.lower = true;
    }
    var r = window.B08random.generate(opts);
    lastRandom = r.password;
    paint(r.password, elRpw);

    elRmeta.textContent = '';
    elRmeta.appendChild(mk('span', 'tag', r.password.length + ' 位'));
    elRmeta.appendChild(mk('span', 'tag ' + (r.bits >= 80 ? 'ok' : (r.bits >= 60 ? '' : 'bad')),
      '≈' + r.bits.toFixed(0) + ' bit'));
    elRmeta.appendChild(mk('span', 'tag', '字符池 ' + r.poolSize + ' 种'));
    elRmeta.appendChild(mk('span', 'tag', '真随机'));
    var st = scoreTag(r.password);
    if (st) elRmeta.insertBefore(st, elRmeta.firstChild);
  }

  [elRlow, elRup, elRdig, elRsym, elRclear].forEach(function (el) {
    el.addEventListener('change', regenRandom);
  });
  elRlen.addEventListener('input', function () {
    elRlenVal.textContent = elRlen.value;
    regenRandom();
  });
  btnRgen.addEventListener('click', regenRandom);
  btnRcopy.addEventListener('click', function () {
    if (!lastRandom) return;
    copyText(lastRandom).then(function () {
      btnRcopy.textContent = '已复制';
      setTimeout(function () { btnRcopy.textContent = '复制'; }, 1200);
    }).catch(function () {
      btnRcopy.textContent = '请长按密码';
      setTimeout(function () { btnRcopy.textContent = '复制'; }, 1800);
    });
  });

  // ============================================================
  // 密码体检
  // ============================================================
  var elChk = $('chkpw');
  var elScoreNum = $('scoreNum'), elScoreLv = $('scoreLv'), elScoreBar = $('scoreBar');
  var elScoreMeta = $('scoreMeta'), elCrack = $('crackTimes'), elScoreMsgs = $('scoreMsgs');

  function scoreColor(s) {
    if (s >= 85) return '#4ade80';
    if (s >= 65) return '#a3e635';
    if (s >= 45) return '#fbbf24';
    if (s >= 25) return '#fb923c';
    return '#f87171';
  }

  // 生成出来就直接告诉用户这个密码能打多少分。
  // 熵和分数是两回事：熵只算「空间有多大」，分数还会扣掉
  // 「命中了常见密码/键盘序列/重复段」这些实际情况。
  // 两个都显示出来才算诚实。
  function scoreTag(pw) {
    if (!window.B08strength || !pw) return null;
    var r = window.B08strength.strength(pw);
    return makeTag(r.score, r.level, '切换到底部「密码体检」标签看完整分析');
  }

  // 句子密码不能用 strength() 算分。
  // strength() 假设攻击者不知道密码怎么来的，只能一位一位盲猜——
  // 那 APPROACHlovey0u1!GE 这种 20 位混大小写的当然是 100 分。
  // 但句子密码的规则是公开的（代码就在 GitHub 上），攻击者不会盲猜，
  // 而是直接穷举「句子 + 种子」：这串密码实际只有 2^15 种可能，
  // 几秒钟就穷举完。所以句子密码只能按熵计分。
  function bitsToScore(bits) {
    if (bits >= 90) return 95;
    if (bits >= 70) return 88;
    if (bits >= 55) return 75;
    if (bits >= 45) return 62;
    if (bits >= 35) return 50;
    if (bits >= 28) return 35;
    if (bits >= 22) return 22;
    return 8;
  }

  function levelOf(score) {
    if (score >= 90) return '很强';
    if (score >= 75) return '强';
    if (score >= 50) return '中';
    if (score >= 25) return '弱';
    return '极弱';
  }

  function scoreTagBits(bits) {
    var score = bitsToScore(bits);
    return makeTag(score, levelOf(score),
      '按密码空间计分：攻击者知道规则，只会穷举句子和种子，共 ' + Math.pow(2, bits).toExponential(1) + ' 种可能');
  }

  function makeTag(score, level, tip) {
    var color = scoreColor(score);
    var el = document.createElement('span');
    el.className = 'tag score';
    el.style.color = color;
    if (tip) el.title = tip;
    var b = document.createElement('b');
    b.textContent = score + ' 分';
    el.appendChild(b);
    el.appendChild(document.createTextNode(' ' + level));
    return el;
  }

  function runCheck() {
    if (!window.B08strength) return;
    var pw = elChk.value;

    if (!pw) {
      elScoreNum.textContent = '\u2014';
      elScoreNum.style.color = '';
      elScoreLv.textContent = '等待输入';
      elScoreBar.style.width = '0';
      elScoreMeta.textContent = '';
      elCrack.textContent = '';
      elScoreMsgs.textContent = '';
      return;
    }

    var r = window.B08strength.strength(pw);
    var color = scoreColor(r.score);

    elScoreNum.textContent = String(r.score);
    elScoreNum.style.color = color;
    elScoreLv.textContent = r.level;
    elScoreBar.style.width = r.score + '%';
    elScoreBar.style.background = color;

    elScoreMeta.textContent = '';
    elScoreMeta.appendChild(mk('span', 'tag', r.length + ' 位'));
    elScoreMeta.appendChild(mk('span', 'tag', '≈' + r.entropy.toFixed(0) + ' bit'));
    elScoreMeta.appendChild(mk('span', 'tag ' + (r.classes >= 3 ? 'ok' : 'bad'), r.classes + ' 类字符'));

    elCrack.textContent = '';
    r.crackTimes.forEach(function (x) {
      var line = mk('div', '');
      line.appendChild(mk('span', '', x.k + '：'));
      line.appendChild(mk('b', '', x.v));
      elCrack.appendChild(line);
    });

    elScoreMsgs.textContent = '';
    r.warnings.forEach(function (w) { elScoreMsgs.appendChild(mk('div', 'msg err', w)); });
    r.suggestions.forEach(function (s) { elScoreMsgs.appendChild(mk('div', 'msg', s)); });
  }

  elChk.addEventListener('input', runCheck);

  loadLast();
  run();
})();
