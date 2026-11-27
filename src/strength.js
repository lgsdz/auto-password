/*
 * B08 密码强度评估
 *
 * 思路参考 zxcvbn：不算「字符集 × 长度」这种理想值，
 * 而是模仿攻击者的实际路线，估「猜中需要多少次」。
 *
 * 攻击者会按这个顺序试：
 *   1. 常见密码表（password / 123456 / admin）
 *   2. 键盘序列（qwerty / asdf / 1234）
 *   3. 重复（aaa / abab）
 *   4. 英文单词 + 数字变形（moon -> m00n）
 *   5. 剩下才真的暴力
 *
 * 每一步命中都要扣熵，因为攻击者走的正是那条捷径。
 */
(function (root) {
  'use strict';

  // ---------- 一、常见密码（按泄露库频次，取头部）----------
  // 命中就直接判死刑：这些排在最前面，几毫秒就试完
  var TOP = ('123456 password 123456789 12345678 12345 qwerty 1234567 111111 ' +
    '123123 admin 1234567890 letmein 000000 abc123 654321 666666 iloveyou ' +
    'password1 1234 qwerty123 1q2w3e 123321 666888 woaini 5201314 a123456 ' +
    '123456a q1w2e3r4 1qaz2wsx zxcvbnm asdfgh 123qwe 1qazxsw2 qazwsx ' +
    'monkey dragon master hello freedom whatever trustno1 sunshine princess ' +
    'welcome shadow superman batman football baseball liverpool arsenal ' +
    'mingming wang123 zhang123 liu123 chen123 11111111 88888888 123456789a').split(' ');

  var TOP_SET = {};
  for (var ti = 0; ti < TOP.length; ti++) TOP_SET[TOP[ti]] = 1;

  // ---------- 二、键盘序列 ----------
  var ROWS = [
    'qwertyuiop', 'asdfghjkl', 'zxcvbnm',
    '1234567890', 'qazwsxedc', '1qaz2wsx', '0987654321'
  ];

  function isKeyboardRun(s) {
    var low = s.toLowerCase();
    if (low.length < 4) return false;
    for (var r = 0; r < ROWS.length; r++) {
      var row = ROWS[r];
      var rev = row.split('').reverse().join('');
      if (row.indexOf(low) >= 0 || rev.indexOf(low) >= 0) return true;
    }
    // 递增/递减序列：abcd / 1357 / zyxw
    var inc = true, dec = true, stepInc = true, stepDec = true;
    for (var i = 1; i < low.length; i++) {
      var d = low.charCodeAt(i) - low.charCodeAt(i - 1);
      if (d !== 1) inc = false;
      if (d !== -1) dec = false;
      if (d !== 2) stepInc = false;
      if (d !== -2) stepDec = false;
    }
    return inc || dec || stepInc || stepDec;
  }

  // ---------- 三、常见英文词（用于拆词攻击）----------
  // 只收高频短词，目的是识别「moon」「love」「big」这种能被词典命中的片段
  var WORDS = ('love moon sun star light dark night day time life death fire water ' +
    'earth wind sky sea river mountain tree flower bird fish wolf tiger dragon ' +
    'king queen prince angel devil god heaven hell dream hope fear soul mind ' +
    'heart blood bone hand head eye face smile tear kiss hug baby girl boy man ' +
    'woman friend family mother father sister brother home house door window ' +
    'room bed food rice meat fish egg milk tea coffee beer wine cake bread ' +
    'big small large great good bad happy sad fast slow hot cold new old young ' +
    'red blue green black white gold silver pink purple gray brown yellow ' +
    'one two three four five six seven eight nine ten hundred thousand million ' +
    'first second third last next best worst more less most least ' +
    'have make take give keep hold come go see look feel think know want need ' +
    'like hate love play work live die win lose find keep leave stay move stop ' +
    'start end open close push pull walk run jump fly swim sing dance sleep wake ' +
    // 代词/副词/连接词：这个工具会把「你」「只」「永远」意译成 you/only/forever，
    // 不收录的话它们会被当成「随机字母」，把熵算高一倍
    'you me my mine your our their his her its we they us them i this that these those ' +
    'only just very really always never forever together tonight today tomorrow ' +
    'here there where when what who why how because before after again still ' +
    'say tell ask answer speak talk hear listen watch read write learn teach show ' +
    'happy lucky crazy magic power super ultra mega hyper turbo master ' +
    'apple orange banana grape lemon peach cherry melon berry ' +
    'car bike train plane ship boat road street city town world country land ' +
    'computer phone music video game movie book paper pen desk chair table ' +
    'cloud rain snow storm wind thunder summer winter spring autumn season ' +
    'only then than there here where when what which who whom whose why how ' +
    'and but not nor yet still just even also very much many some any all ' +
    'single entire whole world life age era boundary border realm ' +
    'bright clear next front forward ahead guard defend keep gift rite ' +
    'hope expect full each mutually help assist language culture writing').split(' ');

  var WORD_SET = {};
  for (var wi = 0; wi < WORDS.length; wi++) WORD_SET[WORDS[wi]] = 1;

  // ---------- 四、工具 ----------
  function log2(x) { return Math.log(x) / Math.LN2; }

  function poolSize(pw) {
    var n = 0;
    if (/[a-z]/.test(pw)) n += 26;
    if (/[A-Z]/.test(pw)) n += 26;
    if (/[0-9]/.test(pw)) n += 10;
    if (/[^A-Za-z0-9]/.test(pw)) n += 33;
    return n || 1;
  }

  // 把全大写还原成小写再查词：MOON 和 moon 在攻击者眼里是同一个词
  function findWords(low) {
    var hits = [];
    for (var i = 0; i < low.length; i++) {
      for (var len = 3; len <= 8 && i + len <= low.length; len++) {
        var seg = low.substr(i, len);
        if (WORD_SET[seg]) hits.push({ at: i, len: len, w: seg });
      }
    }
    // 取不重叠的最长匹配
    hits.sort(function (a, b) { return b.len - a.len || a.at - b.at; });
    var used = {}, out = [];
    for (var h = 0; h < hits.length; h++) {
      var ok = true;
      for (var k = hits[h].at; k < hits[h].at + hits[h].len; k++) if (used[k]) { ok = false; break; }
      if (!ok) continue;
      for (k = hits[h].at; k < hits[h].at + hits[h].len; k++) used[k] = 1;
      out.push(hits[h]);
    }
    return out;
  }

  // leet 还原：m00n -> moon，攻击者第一件事就是干这个
  function unleet(s) {
    return s.toLowerCase()
      .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e')
      .replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't')
      .replace(/8/g, 'b').replace(/9/g, 'g').replace(/@/g, 'a')
      .replace(/\$/g, 's');
  }

  // ---------- 五、主函数 ----------
  function strength(pw) {
    pw = String(pw == null ? '' : pw);
    var warnings = [];
    var suggestions = [];

    if (!pw.length) {
      return {
        score: 0, level: '空', entropy: 0, guesses: 0,
        timeText: '—', warnings: ['请输入密码'], suggestions: [], crackTimes: {}
      };
    }

    var low = pw.toLowerCase();
    var un = unleet(pw);
    var bits = 0;

    // --- 1. 常见密码：一刀切 ---
    // 必须同时查 leet 还原后的结果：P@ssw0rd 在攻击者眼里就是 password，
    // 而 unleet 之后恰好能命中常见表，这才是它真正的不堪一击的强度。
    var naked = low.replace(/[^a-z0-9]/g, '');
    // @ 既可能是 leet 的 a（P@ss），也可能是装饰符号（Passw0rd!@#）。
    // 先剥后还原、先还原后剥，两种顺序各有反例，所以两种都算：
    //   P@ssw0rd     剥后 "pssw0rd" 丢 a，靠「先还原」得到 password
    //   Passw0rd!@#  先还原得 passworda，靠「先剥」得到 password
    var unA = unleet(naked);
    var unB = unleet(low).replace(/[^a-z0-9]/g, '');

    function hitTop(s) { return !!TOP_SET[s]; }
    if (hitTop(low) || hitTop(naked) || hitTop(unA) || hitTop(unB) || hitTop(low.replace(/\d$/, ''))) {
      bits = 8;
      warnings.push('这是常见密码库里的常客' + (unA !== low || unB !== low ? '（去掉 leet 伪装后就是）' : '') + '，几毫秒就能猜到');
      suggestions.push('换一个完全不同的密码，改几个字符没用');
    }

    // 包含常见密码片段：Passw0rd2024 这种，攻击者会按「常见词 + 年份」的
    // 规则生成候选表，而不是把它当 12 位随机字符去暴力。
    if (!bits) {
      var probe = unA.length >= unB.length ? unA : unB;
      for (var tk = 0; tk < TOP.length; tk++) {
        if (TOP[tk].length >= 6 && probe.indexOf(TOP[tk]) >= 0) {
          bits = 24;
          warnings.push('里面包着常见密码「' + TOP[tk] + '」，换个字符、加个年份挡不住针对性攻击');
          break;
        }
      }
    }

    // --- 2. 单一字符/纯重复 ---
    if (!bits) {
      if (/^(.)\1*$/.test(pw)) {
        bits = 4;
        warnings.push('整串都是同一个字符');
      } else if (/^(.{1,8})\1+$/.test(pw)) {
        // 一段到底重复：aA1!aA1! 实际信息量只有前面那一段
        bits = Math.max(6, Math.min(pw.length / 2, 12) * log2(poolSize(pw)));
        warnings.push('整串只是在重复一小段');
      }
    }

    // --- 3. 键盘序列 ---
    if (!bits) {
      var runs = 0;
      var scan = low;
      for (var r = 0; r < ROWS.length; r++) {
        var row = ROWS[r] + '|' + ROWS[r].split('').reverse().join('');
        var parts = row.split('|');
        for (var p = 0; p < parts.length; p++) {
          var seg = parts[p];
          for (var len = 4; len <= seg.length; len++) {
            if (scan.indexOf(seg.substr(0, len)) >= 0) runs = Math.max(runs, len);
          }
        }
      }
      if (runs >= 6) {
        bits = 20;
        warnings.push('含有键盘顺序，如 qwerty / asdf / 1234');
      } else if (runs >= 4) {
        bits = 28;
        warnings.push('含有键盘连续序列');
      }
    }

    // --- 4. 拆词 + 拆数字 ---
    if (!bits) {
      var words = findWords(un);
      var wordBits = 0;
      for (var w = 0; w < words.length; w++) {
        // 每个词约值 12 bit（词表 4000 量级），再按大小写/leet 变形加 3 bit
        wordBits += 12;
        var orig = pw.substr(words[w].at, words[w].len);
        if (orig !== orig.toLowerCase()) wordBits += 2;      // 有大小写变化
        if (/[0-9@$]/.test(orig)) wordBits += 2;             // 有 leet
      }

      // 数字段：连续 4 位以上当日期/年份，只值 12 bit
      var digitRuns = pw.match(/[0-9]+/g) || [];
      var digitBits = 0;
      for (var d = 0; d < digitRuns.length; d++) {
        var run = digitRuns[d];
        if (run.length >= 4) digitBits += 12;
        else digitBits += log2(Math.pow(10, run.length));
      }

      // 剩下的字符按随机算
      var covered = 0;
      for (w = 0; w < words.length; w++) covered += words[w].len;
      for (d = 0; d < digitRuns.length; d++) covered += digitRuns[d].length;
      var rest = Math.max(0, pw.length - covered);
      var restBits = rest * log2(poolSize(pw));

      bits = wordBits + digitBits + restBits;

      // 关键修正：词与词不是独立随机的。
      // 「ONLY love You」不是从 4000 词表里随机抽 3 个，而是一个人
      // 先想好一句中文，再把每个词意译过来——词之间有强搭配关系。
      // 按 12 bit/词 线性相加会虚高一倍：ONLYloveYou1!GE 算到 68.7 bit
      // （86 分），实际它只是「就爱你一个」的输出，空间 15.3 bit。
      // 所以：识别出 >= 2 个词时，按递减封顶（第一个 12 bit，之后每个 6 bit）。
      if (words.length >= 2) {
        var wordCap = 12 + (words.length - 1) * 6 + digitBits + 6;
        if (bits > wordCap) {
          bits = wordCap;
          warnings.push('整串由 ' + words.length + ' 个常见英文词拼起来，是人造句子，不是随机字符');
          suggestions.push('如果这是用记忆句生成的，真实强度只在「句子密码」页能看准');
        } else {
          warnings.push('整串由 ' + words.length + ' 个常见英文词拼起来，词典攻击会很快命中');
          suggestions.push('混入随机字符，别全用单词');
        }
      }
      if (digitRuns.length && /^(19|20)\d\d$/.test(digitRuns[0])) {
        warnings.push('含年份，容易被优先试');
      }
    }

    // --- 5. 长度校正：太短直接压 ---
    if (pw.length < 8) {
      bits = Math.min(bits, pw.length * 3);
      warnings.push('长度只有 ' + pw.length + ' 位，太短');
      suggestions.push('至少 12 位');
    } else if (pw.length < 12 && bits > pw.length * log2(poolSize(pw))) {
      bits = pw.length * log2(poolSize(pw));
    }

    // --- 6. 字符类不足 ---
    var classes = 0;
    if (/[a-z]/.test(pw)) classes++;
    if (/[A-Z]/.test(pw)) classes++;
    if (/[0-9]/.test(pw)) classes++;
    if (/[^A-Za-z0-9]/.test(pw)) classes++;
    if (classes < 3 && bits > 40) {
      bits = Math.max(24, bits * 0.7);
      warnings.push('只用 ' + classes + ' 类字符，很多网站也会拒收');
      suggestions.push('把大写、数字、符号都加上');
    }

    var guesses = Math.pow(2, bits);

    // --- 7. 打分（0-100）---
    // 30 bit 及格（在线可扛），60 bit 良好，80 bit 优秀
    var score;
    if (bits >= 80) score = 100;
    else if (bits >= 60) score = 75 + (bits - 60) * 1.25;
    else if (bits >= 40) score = 50 + (bits - 40) * 1.25;
    else if (bits >= 25) score = 25 + (bits - 25) * 1.67;
    else score = Math.max(1, bits * 1);
    score = Math.round(Math.min(100, score));

    var level;
    if (score >= 85) level = '很强';
    else if (score >= 65) level = '强';
    else if (score >= 45) level = '中等';
    else if (score >= 25) level = '弱';
    else level = '极弱';

    if (!warnings.length && score >= 85) suggestions.push('没什么可挑的，记得别在别处重复用');

    return {
      score: score,
      level: level,
      entropy: bits,
      guesses: guesses,
      warnings: warnings,
      suggestions: suggestions,
      classes: classes,
      length: pw.length,
      crackTimes: crackTimes(guesses)
    };
  }

  // ---------- 六、破解时间 ----------
  // 三个场景，按攻击者能力排：在线撞库 / 拿到哈希（慢哈希）/ 拿到哈希（快哈希）
  function crackTimes(guesses) {
    var scenes = [
      { k: '在线撞库 (10 次/秒)', rate: 10 },
      { k: '服务器被拖库 · bcrypt (1 万次/秒)', rate: 1e4 },
      { k: '服务器被拖库 · MD5 (1000 亿次/秒)', rate: 1e11 }
    ];
    var out = [];
    for (var i = 0; i < scenes.length; i++) {
      var sec = guesses / scenes[i].rate / 2;   // 期望值：试一半
      out.push({ k: scenes[i].k, v: humanTime(sec) });
    }
    return out;
  }

  function humanTime(sec) {
    if (sec < 1e-3) return '瞬间';
    if (sec < 1) return (sec * 1000).toFixed(0) + ' 毫秒';
    if (sec < 60) return sec.toFixed(1) + ' 秒';
    if (sec < 3600) return (sec / 60).toFixed(1) + ' 分钟';
    if (sec < 86400) return (sec / 3600).toFixed(1) + ' 小时';
    if (sec < 86400 * 365) return (sec / 86400).toFixed(0) + ' 天';
    var y = sec / 86400 / 365;
    if (y < 1e4) return y.toFixed(0) + ' 年';
    if (y < 1e8) return (y / 1e4).toFixed(0) + ' 万年';
    if (y < 1e12) return (y / 1e8).toFixed(0) + ' 亿年';
    return '超过宇宙年龄';
  }

  var api = { strength: strength, isKeyboardRun: isKeyboardRun, humanTime: humanTime };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.B08strength = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null));
