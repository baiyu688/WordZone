// 单词卡片：抽题、选项生成、弹层、复活判定
(function () {
  const MACARON = ["#FFD6E0", "#CDE7FF", "#FFF3C4", "#D4F4DD", "#E6D7FF", "#FFE0CC", "#C9F0E8"];

  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // 题干文本：中文释义（有词性时带上词性，如「n. 负担；重担」）
  function questionText(item) {
    if (!item) return "";
    return item.pos ? (item.pos + " " + item.meaning) : String(item.meaning == null ? "" : item.meaning);
  }

  // 选项文本：本游戏为「看中文选英文」，选项展示英文单词
  function optionText(o) { return o ? String(o.word == null ? "" : o.word) : ""; }

  // 按错误次数加权抽取：错题权重=1+count
  function pickWord(bankKey) {
    // 优先走单词逻辑接口（可接入首页选词），无接口时回退原逻辑
    if (window.WordLogic) return window.WordLogic.pick(bankKey);
    const bank = window.WORD_BANK[bankKey] || window.WORD_BANK.cet4;
    const wrong = window.Storage.getWrong();
    const pool = [];
    bank.forEach(w => {
      const weight = wrong[w.word] ? (1 + wrong[w.word].count) : 1;
      for (let i = 0; i < weight; i++) pool.push(w);
    });
    return pool[Math.random() * pool.length | 0];
  }

  // 生成 4 选项（题干给中文释义，选项给英文单词）：1 正确 + 3 干扰（同词性优先）
  function makeOptions(item, bankKey) {
    // 优先走单词逻辑接口（可接入首页选词），无接口时回退原逻辑
    if (window.WordLogic) return window.WordLogic.options(item, bankKey);
    const bank = window.WORD_BANK[bankKey] || window.WORD_BANK.cet4;
    const correct = { word: item.word, correct: true };
    const samePos = bank.filter(w => w.pos === item.pos && w.word !== item.word);
    shuffle(samePos);
    const distractors = samePos.slice(0, 3).map(w => ({ word: w.word }));
    if (distractors.length < 3) {
      const others = bank.filter(w => w.word !== item.word && !distractors.find(d => d.word === w.word));
      shuffle(others);
      while (distractors.length < 3 && others.length) distractors.push({ word: others.shift().word });
    }
    return shuffle([correct, ...distractors]);
  }

  // 显示卡片，返回 Promise<boolean>（答对 true）；支持局部挂载与"开始"键
  function show(item, bankKey, playerLabel, opts) {
    opts = opts || {};
    const isLocal = !!opts.mountEl;
    return new Promise(resolve => {
      const options = makeOptions(item, bankKey);
      let layer;
      if (isLocal) {
        layer = document.createElement("div");
        layer.className = "card-layer";
        opts.mountEl.appendChild(layer);
      } else {
        layer = document.getElementById("cardRoot");
      }
      const optHtml = options.map((o, i) =>
        `<button class="opt" data-i="${i}" style="background:${MACARON[i % MACARON.length]}">${optionText(o)}</button>`).join("");
      layer.innerHTML = `
        <div class="overlay${isLocal ? " local" : ""}">
          <div class="word-card">
            ${playerLabel ? `<div class="tag" style="display:block;text-align:center;margin-bottom:8px">${playerLabel} 触发复活</div>` : ""}
            <div class="q-word">${questionText(item)}</div>
            <div class="q-hint">请选择对应的英文单词</div>
            ${optHtml}
            <div class="feedback" id="fb"></div>
            <button class="btn primary start-btn hidden" type="button" style="display:block;width:100%;margin-top:12px">▶ 开始</button>
          </div>
        </div>`;
      const fb = layer.querySelector("#fb");
      const startBtn = layer.querySelector(".start-btn");
      let answered = false, correct = false;
      const close = () => { if (isLocal) layer.remove(); else layer.innerHTML = ""; };
      // 点击"开始"后才关闭弹层并继续
      startBtn.addEventListener("click", () => { close(); resolve(correct); });
      layer.querySelectorAll(".opt").forEach(btn => {
        btn.addEventListener("click", () => {
          if (answered) return;
          answered = true;
          const i = +btn.dataset.i;
          const opt = options[i];
          correct = !!opt.correct;
          if (opt.correct) {
            btn.classList.add("correct");
            fb.textContent = "✅ 答对！点击开始继续";
            fb.style.color = "#3a8a55";
            window.Storage.removeWrong(item.word);
          } else {
            btn.classList.add("wrong");
            layer.querySelectorAll(".opt").forEach((b, idx) => { if (options[idx].correct) b.classList.add("correct"); });
            fb.textContent = `❌ 答错。正确：${item.word}`;
            fb.style.color = "#b35a72";
            window.Storage.addWrong(item);
          }
          // 锁定选项，显示"开始"按钮
          layer.querySelectorAll(".opt").forEach(b => { b.style.pointerEvents = "none"; });
          startBtn.classList.remove("hidden");
        });
      });
    });
  }


  window.WordCard = { pickWord, makeOptions, show };
})();