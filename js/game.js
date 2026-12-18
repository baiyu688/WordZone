// 游戏主控：启动一局、复活流程、结算
(function () {
  const Game = {
    state: null,

    start(config) {
      // config: { mode, bankKey, song, speed, onExit }
      const mode = config.mode || "single";
      const song = config.song || { name: "默认练习曲", duration: 60 };
      const speed = config.speed || 4; // px per frame 转 px/s: speed*60
      const bankKey = config.bankKey || "cet4";
      const duration = song.duration || 60;
      const density = Math.max(280, 900 - speed * 60); // ms 间隔

      document.getElementById("homePage").classList.add("hidden");
      document.getElementById("songPage").classList.add("hidden");
      document.getElementById("wrongPage").classList.add("hidden");
      document.getElementById("resultPage").classList.add("hidden");
      document.getElementById("gamePage").classList.remove("hidden");
      document.getElementById("songNameEl").textContent = song.name + (mode === "single" ? " · 单人" : mode === "coop" ? " · 双人协作" : " · 双人竞技");

      const playArea = document.getElementById("playArea");
      playArea.innerHTML = "";

      const lifePerPlayer = mode === "coop" ? 3 : 3; // 协作共享 3；竞技各 3
      const state = {
        mode, bankKey, song, speed, duration,
        players: [],
        sharedLife: mode === "coop" ? lifePerPlayer : null,
        totalMiss: 0,
        newWrong: [],
        audio: null,
        config
      };
      this.state = state;

      const buildPlayer = (label, container, keyMap, keyLabels, trackCount, statPos) => {
        const eng = new window.PianoEngine(container, {
          speed: speed * 80,
          density,
          duration,
          playerLabel: label,
          keyMap,
          keyLabels,
          trackCount,
          onHit: (e) => this._updateStats(),
          onMiss: (e) => this._onMiss(label, e),
          onResumed: (e) => this._onResumed(label, e),
          onEnd: (e) => this._onPlayerEnd(label, e)
        });
        const p = { label, engine: eng, life: mode === "coop" ? null : lifePerPlayer, finished: false, score: 0, miss: 0, maxCombo: 0, container };
        state.players.push(p);
        // 竞技模式：每个半屏右上/近端显示各自分数与复活次数
        if (mode === "versus") {
          const statEl = document.createElement("div");
          statEl.className = "player-stat";
          if (statPos === "bottom") {
            statEl.style.top = "auto";
            statEl.style.bottom = "calc(14% + 12px)";
          }
          statEl.textContent = `${label} · 分数 0 · 复活 ${p.life}`;
          container.appendChild(statEl);
          p.statEl = statEl;
        }
        return p;
      };

      if (mode === "single") {
        buildPlayer("玩家", playArea, ["a","s","d","f"], ["A","S","D","F"], 4);
      } else if (mode === "coop") {
        // 双人协作：单屏八轨道，左 4 轨 asdf / 右 4 轨 hjkl，共享生命
        buildPlayer("双人协作", playArea, ["a","s","d","f","h","j","k","l"], ["A","S","D","F","H","J","K","L"], 8);
      } else if (mode === "versus") {
        // 双人竞技：宽屏左右分屏；手机窄屏上下分屏
        const isMobile = window.innerWidth <= 600;
        playArea.style.display = "flex";
        playArea.style.flexDirection = isMobile ? "column" : "row";
        const p1Wrap = document.createElement("div");
        p1Wrap.className = "play-area";
        p1Wrap.style.flex = "1";
        p1Wrap.style.position = "relative";
        const p2Wrap = document.createElement("div");
        p2Wrap.className = "play-area";
        p2Wrap.style.flex = "1";
        p2Wrap.style.position = "relative";
        if (isMobile) {
          // 手机上下分屏：上半屏整体旋转 180°，两人面对面、各点自己一头的按键
          p1Wrap.style.transform = "rotate(180deg)";
        }
        playArea.appendChild(p1Wrap);
        playArea.appendChild(p2Wrap);
        const statPos = isMobile ? "bottom" : "top";
        buildPlayer("玩家A", p1Wrap, ["a","s","d","f"], ["A","S","D","F"], 4, statPos);
        buildPlayer("玩家B", p2Wrap, ["h","j","k","l"], ["H","J","K","L"], 4, statPos);
      }

      // 启动音频（若有）
      if (song.audioUrl) {
        try {
          const audio = new Audio(song.audioUrl);
          audio.play().catch(() => {});
          state.audio = audio;
        } catch (e) {}
      }

      state.players.forEach(p => p.engine.start());
      this._updateStats();
    },

    _updateStats() {
      const s = this.state;
      let score = 0, combo = 0;
      s.players.forEach(p => {
        score += p.engine.score;
        combo = Math.max(combo, p.engine.combo);
        if (p.statEl) {
          const ownLife = s.mode === "coop" ? s.sharedLife : p.life;
          p.statEl.textContent = `${p.label} · 分数 ${p.engine.score} · 复活 ${ownLife}`;
        }
      });
      const life = s.mode === "coop" ? s.sharedLife : s.players.reduce((a, p) => a + p.life, 0);
      document.getElementById("scoreEl").textContent = score;
      document.getElementById("comboEl").textContent = combo;
      document.getElementById("lifeEl").textContent = life;
    },

    _onMiss(label, engine) {
      const s = this.state;
      this._updateStats();
      const player = s.players.find(p => p.label === label);
      const isVersus = s.mode === "versus";
      // 复活机会：协作共享，其余各自
      const life = s.mode === "coop" ? s.sharedLife : player.life;

      if (life <= 0) {
        // 无复活机会，该玩家失败
        player.finished = true;
        player.engine.stop();
        this._checkAllEnd();
        return;
      }

      // 竞技：只暂停失误方、弹窗只覆盖该玩家半屏，互不影响；协作/单人：整局暂停
      if (isVersus) player.engine.pause();
      else s.players.forEach(p => p.engine.pause());
      if (!isVersus && s.audio) s.audio.pause();

      const word = window.WordCard.pickWord(s.bankKey);
      const opts = isVersus ? { mountEl: player.container } : {};
      // 答题后需点击"开始"才继续（WordCard 内处理）
      window.WordCard.show(word, s.bankKey, label, opts).then(ok => {
        // 答对不扣复活次数，答错才扣；答错记入错题本
        if (!ok) {
          if (s.mode === "coop") s.sharedLife--;
          else player.life--;
          s.newWrong.push(word);
        }
        s.totalMiss++;
        this._updateStats();
        // 恢复前先清理判定点附近/危险区的方块，保证答题点「开始」后方块离点击点有反应距离
        // 恢复：竞技只恢复失误方，其他恢复全部
        if (isVersus) { if (!player.finished) { player.engine.clearDangerZone(); player.engine.resume(); } }
        else s.players.forEach(p => { if (!p.finished) { p.engine.clearDangerZone(); p.engine.resume(); } });
        if (!isVersus && s.audio) s.audio.play().catch(() => {});
      });
    },

    _onPlayerEnd(label, engine) {
      const p = this.state.players.find(p => p.label === label);
      p.finished = true;
      p.score = engine.score;
      p.miss = engine.missCount;
      p.maxCombo = engine.maxCombo;
      this._checkAllEnd();
    },

    _checkAllEnd() {
      const s = this.state;
      if (s.players.every(p => p.finished)) {
        if (s.audio) { s.audio.pause(); s.audio = null; }
        this._showResult();
      }
    },

    _showResult() {
      const s = this.state;
      document.getElementById("gamePage").classList.add("hidden");
      document.getElementById("resultPage").classList.remove("hidden");
      const allPassed = s.players.every(p => p.engine.missCount >= 0 && p.finished);
      const totalScore = s.players.reduce((a, p) => a + (p.engine.score || 0), 0);
      const totalMiss = s.totalMiss;
      document.getElementById("resultTitle").textContent = allPassed ? "🎉 曲目完成" : "💥 曲目结束";
      document.getElementById("resultScore").textContent = totalScore;
      const ul = document.getElementById("resultDetail");
      ul.innerHTML = "";
      s.players.forEach(p => {
        const li = document.createElement("li");
        li.innerHTML = `${p.label}：得分 <b>${p.engine.score}</b> · 失误 <b>${p.engine.missCount}</b> · 最高连击 <b>${p.engine.maxCombo}</b>`;
        ul.appendChild(li);
      });
      if (s.mode === "versus" && s.players.length === 2) {
        const [a, b] = s.players;
        const winner = a.engine.score === b.engine.score ? "平局" : (a.engine.score > b.engine.score ? a.label : b.label);
        const li = document.createElement("li");
        li.innerHTML = `🏆 胜者：<b>${winner}</b>`;
        ul.appendChild(li);
      }
      if (s.newWrong.length) {
        const li = document.createElement("li");
        li.innerHTML = `📝 本局新增错题：<b>${s.newWrong.map(w => w.word).join(", ")}</b>`;
        ul.appendChild(li);
      }
      // 保存进度
      if (s.song.id) {
        window.Storage.setProgress(s.song.id, { passed: allPassed, bestScore: totalScore });
      }
    },

    quit() {
      const s = this.state;
      if (!s) return;
      s.players.forEach(p => { p.engine.unbind(); p.engine.stop(); });
      if (s.audio) { s.audio.pause(); s.audio = null; }
      this.state = null;
      document.getElementById("gamePage").classList.add("hidden");
      document.getElementById("homePage").classList.remove("hidden");
    }
  };
  window.Game = Game;
})();