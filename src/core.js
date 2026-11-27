/*
 * b08 密码派生核心
 *
 * 设计一句话：不查表，只算。字典只负责「这个字怎么读、怎么说」，
 * 密码长什么样由 (种子 + 句子 + 版本) 经 HMAC-SHA256 派生决定。
 *
 * 依赖：sha256.js（自带）、dict.js（构建期生成）
 */
(function (global) {
  'use strict';

  // ============================================================
  // 1. 字典
  // ============================================================
  var PINYIN = null;
  var LEX = null;
  var REV = null;

  function initDict() {
    if (PINYIN) return;
    PINYIN = Object.create(null);
    LEX = Object.create(null);
    REV = Object.create(null);
    var pl = (global.B08_PINYIN || '').split('\n');
    for (var i = 0; i < pl.length; i++) {
      var s = pl[i];
      var k = s.indexOf(':');
      if (k > 0) PINYIN[s.slice(0, k)] = s.slice(k + 1);
    }
    var ll = (global.B08_LEX || '').split('\n');
    for (i = 0; i < ll.length; i++) {
      var t = ll[i];
      var j = t.indexOf(':');
      if (j > 0) LEX[t.slice(0, j)] = t.slice(j + 1).split(',');
    }
    // 反向表：英文词 -> 汉字（可能多个），用于把英文句子先「归一」到汉字
    var rl = (global.B08_REV || '').split('\n');
    for (i = 0; i < rl.length; i++) {
      var r = rl[i];
      var m = r.indexOf(':');
      if (m > 0) REV[r.slice(0, m)] = r.slice(m + 1);
    }
  }

  // ============================================================
  // 2. 规则表：全部是「音/形 -> 符号」，与具体句子无关
  // ============================================================
  var INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l',
    'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w'];

  // 拼音数字谐音（口语习惯，不严格）
  var NUM_HOMO = {
    yi: '1', er: '2', san: '3', si: '4', shi: '4', wu: '5',
    liu: '6', qi: '7', ba: '8', jiu: '9', ling: '0'
  };

  // 数量词 -> 数字候选（按汉字查，不按拼音：按拼音会把「疑」错映射成「亿」）
  // 注意这里是「多给几个备选」，不是「强制只出数字」。
  // 权重 6 高于意译(5)和全拼(4)，所以约一半时候会落到数字上。
  var QUANT = {
    千: ['1k', '1000'],
    万: ['10k', '10000'],
    亿: ['100m', '1e8'],
    百: ['100'],
    十: ['10'],
    两: ['2'],
    双: ['2'],
  };

  // 单个数字字：给一个高权重的数字候选，让「一」大概率变成 1。
  // 注意不是强制，拼音/意译/码点仍在池子里，只是权重低一点。
  var DIGIT = {
    零: '0', 一: '1', 二: '2', 两: '2', 三: '3', 四: '4',
    五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 双: '2',
  };

  // 数字键上档符号
  var KB_SHIFT = {
    '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
    '6': '^', '7': '&', '8': '*', '9': '(', '0': ')'
  };

  // 安全符号集：避开 & < > " ' / \ 这些在 URL/HTML/老系统里会出事的字符
  var SAFE_SYMBOLS = '!@#$%^*-_=+';

  // leet 替换
  var LEET = { a: '4', e: '3', i: '1', o: '0', s: '5', t: '7', b: '8', g: '9' };

  function initialOf(full) {
    for (var i = 0; i < INITIALS.length; i++) {
      if (full.indexOf(INITIALS[i]) === 0) return INITIALS[i];
    }
    return full.charAt(0);
  }

  function isHan(ch) {
    var c = ch.charCodeAt(0);
    return c >= 0x4e00 && c <= 0x9fff;
  }

  // ============================================================
  // 3. 密钥流
  // ============================================================
  function Stream(bytes) {
    this.b = bytes;
    this.i = 0;
  }
  Stream.prototype.rnd = function (n) {
    if (this.i + 2 > this.b.length) throw new Error('密钥流耗尽');
    var v = (this.b[this.i] << 8) | this.b[this.i + 1];
    this.i += 2;
    return v % n;
  };
  Stream.prototype.pick = function (arr) { return arr[this.rnd(arr.length)]; };

  function makeStream(seed, context, needBytes) {
    var keyBytes = global.B08utf8(seed);
    var parts = [];
    var got = 0;
    var counter = 0;
    while (got < needBytes) {
      var msg = global.B08utf8('b08pw|' + counter + '|' + context);
      var block = global.B08hmac(keyBytes, msg);
      parts.push(block);
      got += block.length;
      counter++;
    }
    var out = new Uint8Array(got);
    var off = 0;
    for (var i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
    return new Stream(out);
  }

  // ============================================================
  // 4. 单字 -> 候选片段
  // ============================================================
  function analyze(ch) {
    var rec = PINYIN[ch];
    if (!rec) {
      // 生僻字：只能给码点，保证不崩
      var cp = ch.codePointAt(0);
      return { ch: ch, unknown: true, full: '', tone: 0, initial: '', cp: cp };
    }
    return {
      ch: ch,
      full: rec.slice(0, -1),
      tone: parseInt(rec.slice(-1), 10),
      initial: initialOf(rec.slice(0, -1)),
      cp: ch.codePointAt(0),
      lex: LEX[ch] || null
    };
  }

  function candidatesOf(info, opt) {
    var list = [];

    // ---------- 英文词：先反查成汉字，用汉字的候选池 ----------
    // 一个英文词可能对应多个汉字（love -> 爱 / 宠），候选池取并集，
    // 这就是反查的价值：候选从「love/LOVE/l0ve」变成十个可选。
    if (info.type === 'word') {
      if (info.hans) {
        for (var h = 0; h < info.hans.length; h++) {
          var sub = candidatesOf(analyze(info.hans.charAt(h)), opt);
          for (var k = 0; k < sub.length; k++) {
            if (!hasForm(list, sub[k].f)) list.push(sub[k]);
          }
        }
        // 英文原词本身也留一个位子：看到 AI 或者 love 都不意外
        if (!hasForm(list, info.word)) {
          list.push({ f: info.word, src: '原词', w: 5 });
        }
      } else {
        // 反查不到：只有它自己
        list.push({ f: info.word, src: '原词', w: 6 });
        if (info.word.length > 2) list.push({ f: info.word.charAt(0), src: '首字母', w: 1 });
      }
      return list;
    }

    if (info.unknown) {
      // 生僻字：只能给码点，保证不崩
      list.push({ f: String(info.cp % 97), src: '码点', w: 1 });
      return list;
    }

    // ---------- 数字字（零一二两三四五六七八九双）：只出数字和拼音 ----------
    // 不要意译。CC-CEDICT 给「一」的是 single / entire / whole，
    // 全是「一个整体」那个义项，跟「就爱你一个」毫无关系，
    // 生成出来是 en71r3，没人能读。也不要声调/码点，它们是纯噪声。
    var dg = DIGIT[info.ch];
    if (dg) {
      list.push({ f: dg, src: '数字', w: 15 });
      list.push({ f: info.full, src: '全拼', w: 3 });
      list.push({ f: info.initial, src: '声母', w: 1 });
      return list;
    }

    // ---------- 普通字 ----------
    // 意译：CC-CEDICT 第一个释义最准，后面递减，7 / 3 / 1
    if (info.lex) {
      var lexW = [7, 3, 1];
      for (var i = 0; i < info.lex.length; i++) {
        list.push({ f: info.lex[i], src: '意译', w: lexW[i] || 1 });
      }
    }
    // 全拼：没有意译的字（如「个」），全拼是唯一能读的候选，权重拉高
    list.push({ f: info.full, src: '全拼', w: info.lex ? 4 : 8 });
    var nh = NUM_HOMO[info.full];
    if (nh) list.push({ f: nh, src: '谐音', w: 3 });
    var q = QUANT[info.ch];
    if (q) {
      for (var qi = 0; qi < q.length; qi++) {
        list.push({ f: q[qi], src: '量词', w: 6 });
      }
    }
    list.push({ f: info.initial, src: '声母', w: info.lex ? 2 : 1 });
    // 不再给声调候选。声调数字（月->4）无法从原字反推，
    // 而且每个字都有 1 份权重，字一多就必然会出现：
    // 10 字句至少一个声调数字的概率超过 40%。
    // 去掉后每字只能出意译/全拼/谐音/量词/声母，全部可读。
    // 缺数字由 ensureClass 在最后统一补一个，只牺牲一个字。
    return list;
  }

  function weightedPick(list, stream) {
    var total = 0;
    for (var i = 0; i < list.length; i++) total += list[i].w;
    var r = stream.rnd(total);
    for (i = 0; i < list.length; i++) {
      r -= list[i].w;
      if (r < 0) return list[i];
    }
    return list[list.length - 1];
  }

  function entropyOf(list) {
    var total = 0;
    for (var i = 0; i < list.length; i++) total += list[i].w;
    var h = 0;
    for (i = 0; i < list.length; i++) {
      var p = list[i].w / total;
      h -= p * (Math.log(p) / Math.LN2);
    }
    return h;
  }

  // ============================================================
  // 5. 变形：大小写 / leet / 数字转键盘符号
  // ============================================================
  function toLeet(s) {
    // 首字母永远不替换：它是你认出这个词的唯一锚点。
    // 反例：「爱」的第三个释义是 tend，全字替换会变成 73nd，
    // 首字母 t 一没就没人知道那是 tend。保留后是 t3nd，能认。
    if (!s.length) return s;
    var out = s.charAt(0);
    for (var i = 1; i < s.length; i++) {
      var c = s.charAt(i).toLowerCase();
      out += LEET[c] || c;
    }
    return out;
  }

  function deform(cand, stream, opt) {
    var text = cand.f;
    var src = cand.src;
    var isAlpha = /^[a-z]+$/.test(text);
    var isDigit = /^[0-9]+$/.test(text);

    if (isAlpha) {
      // 四种变形，全部由种子决定：
      // 0 原样小写 / 1 首字母大写 / 2 全大写 / 3 leet（o→0 e→3…）
      // leet 只会在开关允许时参与，且只对真有可替换字符的词生效。
      var modes = opt.leet ? 4 : 3;
      var mode = stream.rnd(modes);
      if (mode === 1) text = text.charAt(0).toUpperCase() + text.slice(1);
      else if (mode === 2) text = text.toUpperCase();
      else if (mode === 3) {
        var l = toLeet(text);
        // 首字母不替换（toLeet 里保证），所以这里只要真有变化就用
        if (l !== text.toLowerCase()) { text = l; src = src + '+leet'; }
      }
    } else if (isDigit && text.length === 1 && KB_SHIFT[text]) {
      // 有语义的数字不位移：1 变成 ! 之后，用户就不知道那里原本是「一」了。
      // 「有语义」包括：数字字（一->1）、谐音（就->9）、量词（千->1k 的 1）。
      // 只有纯声调产生的数字（自 2026-11 起已不再作为候选）才允许位移。
      // 无论走不位移，都要消耗一次随机数，保证字节流对齐。
      var roll = stream.rnd(100);
      var semantic = cand.src.indexOf('数字') >= 0 ||
        cand.src.indexOf('谐音') >= 0 || cand.src.indexOf('量词') >= 0;
      if (!semantic && roll < 30) {
        text = KB_SHIFT[text];
        src = '声调→符号';
      }
    }
    return { text: text, src: src };
  }

  // ============================================================
  // 6. 主函数
  // ============================================================
  function normalizeSentence(s) {
    // NFC：保证同一句话在手机/电脑上字节一致，否则同一输入会出不同密码
    if (s.normalize) s = s.normalize('NFC');
    var out = '';
    for (var i = 0; i < s.length; i++) {
      if (isHan(s.charAt(i))) out += s.charAt(i);
    }
    return out;
  }

  // 把句子切成 token：汉字按字切，连续英文字母按词切。
  // 数字、标点、其他语言（日文假名/韩文/西里尔）直接丢弃——
  // 它们在词表里没有对应条目，硬塞码点只会得到一串读不出来的数字。
  function tokenizeSentence(s) {
    if (s.normalize) s = s.normalize('NFC');
    var out = [];
    var buf = '';
    function flush() {
      if (buf) { out.push({ type: 'word', text: buf }); buf = ''; }
    }
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (isHan(ch)) {
        flush();
        out.push({ type: 'han', text: ch });
      } else if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
        buf += ch;
      } else {
        flush();
      }
    }
    flush();
    return out;
  }

  // 英文词：先反查成汉字，拿汉字的候选池（moon -> 月 -> moon/MOON/m00n/yue/y/4）。
  // 反查不到（the / and / is 这类）就退回单词本身，至少能出一个字符。
  function analyzeWord(word) {
    var w = word.toLowerCase();
    var hans = REV[w] || null;
    return { type: 'word', word: w, raw: word, hans: hans, ch: w };
  }

  function hasForm(list, f) {
    for (var i = 0; i < list.length; i++) if (list[i].f === f) return true;
    return false;
  }

  function estimateBits(candCount, alphaModes) {
    var b = 0;
    if (candCount > 1) b += Math.log(candCount) / Math.LN2;
    if (alphaModes > 1) b += Math.log(alphaModes) / Math.LN2;
    return b;
  }

  /**
   * @param {Object} o
   * @param {string} o.sentence  记忆句（可以是诗词，公开无妨）
   * @param {string} o.seed      种子，任意字符串（真正的秘密）
   * @param {number} [o.version] 版本号，默认 1
   * @param {number} [o.targetLen] 目标长度，默认 18
   * @param {boolean} [o.leet]   是否启用 leet 替换，默认 false
   * @param {number} [o.tail]    定熵尾巴位数，默认 0（纯可记）
   */
  function generate(o) {
    initDict();
    var warnings = [];
    var rawSentence = o.sentence == null ? '' : String(o.sentence);
    var toks = tokenizeSentence(rawSentence);
    if (!toks.length) throw new Error('句子里没有可识别的汉字或英文单词');
    // 一个 token 只出一个片段，所以句子太短必然生不出可用密码。
    // 与其吐出一个 6 位的残废密码，不如直接拒绝并说清楚。
    if (toks.length < 4) {
      throw new Error('句子只有 ' + toks.length + ' 个字/词，太短了（至少 4 个，建议 8 个以上）');
    }

    var seed = o.seed == null ? '' : String(o.seed);
    if (seed.length === 0) throw new Error('种子不能为空（哪怕一个空格也行，但不能没有）');
    if (seed.trim().length < 4) {
      warnings.push('种子太短（' + seed.trim().length + ' 个字符），容易被猜到');
    } else if (seed.trim().length < 8) {
      warnings.push('种子偏短，建议至少 8 个字符或 6 个随机汉字');
    }

    // 种子熵粗估：人编的汉字按 9 bit/字、其他字符按 5 bit/字符。
    // 这只是提醒量级，不是精确值——真正随机的 6 个汉字实际是 71 bit，这里会低估。
    var seedBits = 0;
    for (var si = 0; si < seed.length; si++) {
      seedBits += isHan(seed.charAt(si)) ? 9 : 5;
    }

    var version = o.version == null ? 1 : parseInt(o.version, 10) || 1;
    var targetLen = o.targetLen == null ? 22 : Math.max(12, Math.min(32, parseInt(o.targetLen, 10) || 22));
    var tail = o.tail == null ? 0 : Math.max(0, Math.min(8, parseInt(o.tail, 10) || 0));
    var opt = { leet: !!o.leet };

    var skipped = [];
    var chars = [];
    var wordCount = 0;
    var revHit = 0;
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i];
      var info;
      if (t.type === 'han') {
        info = analyze(t.text);
        if (info.unknown) skipped.push(t.text);
      } else {
        info = analyzeWord(t.text);
        wordCount++;
        if (info.hans) revHit++;
        else skipped.push(t.text);
      }
      chars.push(info);
    }
    if (skipped.length && wordCount === 0) {
      warnings.push('这 ' + skipped.length + ' 个字不在字典里（' + skipped.join('') + '），只能输出码点数字，基本读不出来');
      if (skipped.length / chars.length > 0.4) {
        warnings.push('生字超过四成，建议换一句常见的话');
      }
    } else if (skipped.length) {
      warnings.push('这 ' + skipped.length + ' 个词查不到对应汉字（' + skipped.slice(0, 6).join(' ') + '），只能用原词本身');
    }
    if (wordCount > 0) {
      warnings.push('句子含 ' + wordCount + ' 个英文单词（' + revHit + ' 个能反查到汉字）。' +
        '英文单词本身是可猜的，强度低于同长度的中文句子，建议只用于低价值账户');
    }
    if (chars.length < 6) {
      warnings.push('句子只有 ' + chars.length + ' 个字/词，密码可能偏短，建议 8 个以上');
    }

    // context 拼法要分两种，这是为了兼容：
    // 纯中文句子继续用旧格式（汉字直接拼接），否则升级后老密码全变，
    // 用户拿着旧密码登不上。含英文词的新句子才用 token 格式，
    // 因为「i love you」和「iloveyou」在旧格式下会拼成同一个串。
    var context = '';
    if (wordCount > 0) {
      for (i = 0; i < toks.length; i++) context += toks[i].type + ':' + toks[i].text + '|';
      context += 'v' + version;
    } else {
      for (i = 0; i < toks.length; i++) context += toks[i].text;
      context += '|v' + version;
    }
    // 每个字消耗 2 字节选候选 + 2 字节选变形，留足余量
    var stream = makeStream(seed, context, Math.max(64, chars.length * 8 + 32));

    var tokens = [];
    var bits = 0;
    var len = 0;
    var n = chars.length;
    // 长度降级策略：
    //  短句（≤6 字）不降级——降级的代价是候选池被压到单字母，
    //    实测 5 字句降级后密码空间只有 16 bit，比不限制长度差得多。
    //  长句（≥7 字）才限在 targetLen+6，否则密码会到 40 位以上。
    var maxLen = n <= 6 ? 9999 : targetLen + 6;

    // 第一轮：每个字恰好出一个片段，按权重选（意译/全拼优先），
    // 不预先卡长度——先保证可读，长度超了再降级
    for (i = 0; i < n; i++) {
      var cands = candidatesOf(chars[i], opt);
      var cand = weightedPick(cands, stream);
      var tok = deform(cand, stream, opt);
      tok.ch = chars[i].ch;
      tokens.push(tok);
      len += tok.text.length;
      bits += entropyOf(cands);
      if (/^[a-zA-Z]/.test(tok.text)) bits += Math.log(opt.leet ? 4 : 3) / Math.LN2;
    }

    // 致命检查：如果每个字都只有一种写法，种子就完全没参与，
    // 密码等于把句子直接翻译出来。典型例子：「一二三四五六七八九十」
    // 会得到固定的 12345678910，任何人知道句子就能算出密码。
    if (bits < 1e-9) {
      throw new Error('这句话里每个字都只有一种写法，种子完全用不上，密码等于明文。换一句有多样写法的句子。');
    }
    if (bits < 25) {
      // 实测：5 字句约 6x10^4（16 bit），8 字句约 6x10^8（29 bit）。
      // 差距是字数决定的，调参数改不了，必须让用户看见。
      warnings.push('这句话只能产生约 10^' + Math.round(bits * 0.301) +
        ' 种密码（约 ' + bits.toFixed(0) + ' bit），容易被穷举。建议用 8 字以上的句子。');
    }

    // 定熵尾巴（可选）：直接由密钥流取字符，不可记忆，用来补安全
    var TAIL_SET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    if (tail > 0) {
      var tailStr = '';
      for (i = 0; i < tail; i++) tailStr += TAIL_SET.charAt(stream.rnd(TAIL_SET.length));
      tokens.push({ text: tailStr, src: '安全尾巴', ch: '' });
      len += tail;
      bits += tail * (Math.log(TAIL_SET.length) / Math.LN2);
    }

    // 太长：从尾部开始把长片段降级成同一个字的短说法，保持可推导
    for (i = tokens.length - 1; i >= 0 && len > maxLen; i--) {
      var t = tokens[i];
      if (!t.ch || t.text.length <= 2) continue;
      var alts = [];
      var all = candidatesOf(analyze(t.ch), opt);
      for (var a = 0; a < all.length; a++) {
        if (all[a].f.length <= 2) alts.push(all[a]);
      }
      if (!alts.length) continue;
      var nc = weightedPick(alts, stream);
      var nt = deform(nc, stream, opt);
      nt.ch = t.ch;
      len -= t.text.length - nt.text.length;
      tokens[i] = nt;
    }

    // 太短不靠「整句再来一遍」凑长度。重复同一批字会让密码看起来像复读机，
    // 也破坏了「一个字对应一个片段」的可推导性。
    // 长度警告放在保底之后：保底会追加数字和符号，提前算会少报 1~2 位
    // （实测曾经报「只有 13 位」，而实际输出是 14 位）。

    // 保底：必须同时含「数字」和「符号」，否则很多网站直接拒收。
    // 做法是「末尾追加」，不是「改造某个字」。
    // 改造会把一个字整个吃掉：用户看到 $ ，完全不知道那原本是「个」还是「霜」。
    // 追加虽然让密码多 2 位，但一个字都没丢，而且规则固定好记。
    function lastTone() {
      for (var q = tokens.length - 1; q >= 0; q--) {
        if (!tokens[q].ch) continue;
        var inf = analyze(tokens[q].ch);
        if (inf.tone) return inf.tone;
      }
      return 4;
    }
    function joined() {
      var s = '';
      for (var i2 = 0; i2 < tokens.length; i2++) s += tokens[i2].text;
      return s;
    }

    if (!/[0-9]/.test(joined())) {
      var toneChar = String(lastTone());
      tokens.push({ text: toneChar, src: '补数字(取末字声调)', ch: '' });
      len += toneChar.length;
    }

    if (!/[^A-Za-z0-9]/.test(joined())) {
      // 找片段里最后一个数字字符，在它后面插入键盘上档符号（1 -> 1!）。
      // 不能只认「纯数字」片段：1k / 1000 这种含数字但不是纯数字的
      // 也要能用，否则符号覆盖率会从 100% 掉到 85%。
      for (var q2 = tokens.length - 1; q2 >= 0; q2--) {
        var t2 = tokens[q2].text;
        var at = -1;
        for (var k = t2.length - 1; k >= 0; k--) {
          if (/[0-9]/.test(t2.charAt(k))) { at = k; break; }
        }
        if (at < 0) continue;
        var sym = KB_SHIFT[t2.charAt(at)] || '!';
        tokens[q2].text = t2.slice(0, at + 1) + sym + t2.slice(at + 1);
        tokens[q2].src += '+符号';
        len += 1;
        break;
      }
    }

    // 大小写保底：只动一个字符，不改变可读性
    var finalLen = joined().length;
    if (finalLen < 14) {
      warnings.push('密码只有 ' + finalLen + ' 位，太短，网站很可能拒收。换一句更长的句子。');
    }
    var probe = '';
    for (i = 0; i < tokens.length; i++) probe += tokens[i].text;
    if (!/[A-Z]/.test(probe)) {
      for (i = 0; i < tokens.length; i++) {
        if (/^[a-z]/.test(tokens[i].text)) {
          tokens[i].text = tokens[i].text.charAt(0).toUpperCase() + tokens[i].text.slice(1);
          tokens[i].src = tokens[i].src + '(首字母大写)';
          break;
        }
      }
    }
    probe = '';
    for (i = 0; i < tokens.length; i++) probe += tokens[i].text;
    if (!/[a-z]/.test(probe)) {
      for (i = 0; i < tokens.length; i++) {
        if (/[A-Z]/.test(tokens[i].text)) {
          tokens[i].text = tokens[i].text.toLowerCase();
          break;
        }
      }
    }

    var password = '';
    for (i = 0; i < tokens.length; i++) password += tokens[i].text;

    // 字符类自查
    var hasUpper = /[A-Z]/.test(password);
    var hasLower = /[a-z]/.test(password);
    var hasDigit = /[0-9]/.test(password);
    var hasSymbol = /[^A-Za-z0-9]/.test(password);
    if (!hasUpper || !hasLower || !hasDigit || !hasSymbol) {
      warnings.push('本次结果缺字符类（大写/小写/数字/符号），可加长句子或开尾巴');
    }

    return {
      password: password,
      tokens: tokens,
      length: password.length,
      entropyBits: bits,
      seedBits: seedBits,
      effectiveBits: Math.min(bits, seedBits),
      hasUpper: hasUpper, hasLower: hasLower, hasDigit: hasDigit, hasSymbol: hasSymbol,
      warnings: warnings,
      sentence: rawSentence,
      tokensIn: toks,
      version: version
    };
  }

  global.B08 = {
    generate: generate,
    initDict: initDict,
    __PINYIN: function () { return PINYIN; },
    __LEX: function () { return LEX; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
