// 单词逻辑接口
// 统一为钢琴块提供「取词 / 生成选项」能力，作为游戏与单词来源之间的接口层：
//   · 若首页已通过「选词」设置本次考察单词（与其他小游戏同款的 wordzone_session_words），
//     则优先使用这批词，题型为「看英文选中文」；
//   · 否则完全沿用游戏原有的四/六级词库（WORD_BANK）与「词性 + 释义」题型，原功能不变。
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

    // 生成 4 个选项，结构与原有 makeOptions 一致：[{ pos, meaning, correct }]
    options(item, bankKey) {
      if (hasSession) {
        // 看英文选中文：1 正确 + 3 干扰（干扰取自单词本已背单词，其次本批选词）
        const distPool = (learnedAll.length ? learnedAll : sessionWords);
        const seen = {};
        const wrongs = [];
        distPool.forEach(w => {
          if (!w || !w.cn) return;
          const cn = String(w.cn);
          if (cn === item.meaning) return;
          if (seen[cn]) return;
          seen[cn] = 1;
          wrongs.push(cn);
        });
        shuffle(wrongs);
        const picked = wrongs.slice(0, 3);
        // 兜底：干扰不足 3 个时，从本批选词补
        if (picked.length < 3) {
          sessionWords.forEach(w => {
            if (picked.length >= 3) return;
            const cn = String(w.cn || '');
            if (!cn || cn === item.meaning) return;
            if (picked.indexOf(cn) >= 0) return;
            picked.push(cn);
          });
        }
        const opts = [{ pos: '', meaning: item.meaning, correct: true }]
          .concat(picked.map(cn => ({ pos: '', meaning: cn, correct: false })));
        return shuffle(opts);
      }
      // —— 回退：原有「同词性优先」干扰项逻辑 ——
      const bank = (window.WORD_BANK && (window.WORD_BANK[bankKey] || window.WORD_BANK.cet4)) || [];
      const correct = { pos: item.pos, meaning: item.meaning, correct: true };
      const samePos = bank.filter(w => w.pos === item.pos && w.word !== item.word && w.meaning !== item.meaning);
      shuffle(samePos);
      const distractors = samePos.slice(0, 3).map(w => ({ pos: w.pos, meaning: w.meaning, correct: false }));
      if (distractors.length < 3) {
        const others = bank.filter(w => w.word !== item.word && w.meaning !== item.meaning && !distractors.find(d => d.meaning === w.meaning));
        shuffle(others);
        while (distractors.length < 3 && others.length) {
          distractors.push({ pos: others[0].pos, meaning: others.shift().meaning, correct: false });
        }
      }
      return shuffle([correct, ...distractors]);
    }
  };

  window.WordLogic = WordLogic;
})();