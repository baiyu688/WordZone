// 单词逻辑接口
// 统一为钢琴块提供「取词 / 生成选项」能力，作为游戏与单词来源之间的接口层：
//   · 若首页已通过「选词」设置本次考察单词（与其他小游戏同款的 wordzone_session_words），
//     则优先使用这批词，题型为「看中文选英文」；
//   · 否则完全沿用游戏原有的四/六级词库（WORD_BANK），题型同为「看中文选英文」。
(function () {
  const SESSION_KEY = 'wordzone_session_words';
  const WB_KEY = 'wordzone_wordbook_v1';

  // 读取 { en, cn } 列表（首页选词 / 单词本已背单词）
  function readList(key, field) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const d = JSON.parse(raw);
      const arr = d && d[field];
      if (!Array.isArray(arr)) return [];
      return arr.filter(w => w && w.en).map(w => ({
        en: String(w.en),
        cn: String(w.cn == null ? '' : w.cn)
      }));
    } catch (e) { return []; }
  }

  const sessionWords = readList(SESSION_KEY, 'words');   // 首页本次选词
  const learnedAll = readList(WB_KEY, 'learned');        // 单词本已背单词（用作干扰项池）
  const hasSession = sessionWords.length > 0;

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.random() * (i + 1) | 0;
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  const WordLogic = {
    hasSession,
    sessionWords,
    learnedAll,

    // 取一个待考察词。返回结构与原有词条兼容：{ word, pos, meaning, raw, source }
    pick(bankKey) {
      if (hasSession) {
        const w = sessionWords[Math.random() * sessionWords.length | 0];
        return { word: w.en, pos: '', meaning: w.cn, raw: w, source: 'session' };
      }
      // —— 回退：原有四/六级词库 + 错题加权 ——
      const bank = (window.WORD_BANK && (window.WORD_BANK[bankKey] || window.WORD_BANK.cet4)) || [];
      const wrong = (window.Storage && window.Storage.getWrong && window.Storage.getWrong()) || {};
      const pool = [];
      bank.forEach(w => {
        const weight = wrong[w.word] ? (1 + wrong[w.word].count) : 1;
        for (let i = 0; i < weight; i++) pool.push(w);
      });
      const it = pool.length ? pool[Math.random() * pool.length | 0] : { word: '—', pos: '', meaning: '' };
      return { word: it.word, pos: it.pos, meaning: it.meaning, raw: it, source: 'bank' };
    },

    // 生成 4 个选项（题干给中文释义，选项给英文单词）：1 正确 + 3 干扰
    options(item, bankKey) {
      const correct = { word: item.word, correct: true };
      const picked = [];
      const seen = {};
      if (item.word) seen[item.word] = 1;
      const pushWord = (en) => {
        if (picked.length >= 3) return;
        const w = String(en == null ? '' : en);
        if (!w || seen[w]) return;
        seen[w] = 1;
        picked.push({ word: w, correct: false });
      };
      if (hasSession) {
        // 干扰项取自单词本已背单词，其次本批选词
        const distPool = learnedAll.length ? learnedAll : sessionWords;
        const byCn = shuffle(distPool.slice());
        byCn.forEach(w => pushWord(w.en));
        if (picked.length < 3) sessionWords.forEach(w => pushWord(w.en));
      } else {
        // —— 回退：原有四/六级词库，同词性优先 ——
        const bank = (window.WORD_BANK && (window.WORD_BANK[bankKey] || window.WORD_BANK.cet4)) || [];
        const samePos = shuffle(bank.filter(w => w.pos === item.pos && w.word !== item.word));
        samePos.forEach(w => pushWord(w.word));
        if (picked.length < 3) {
          const others = shuffle(bank.filter(w => w.word !== item.word));
          others.forEach(w => pushWord(w.word));
        }
      }
      return shuffle([correct].concat(picked));
    }
  };

  window.WordLogic = WordLogic;
})();