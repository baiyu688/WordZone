// 游戏流程（重写版）
// 负责：建立玩家/分屏、出块调度、分数与复活、单词题、音乐、结算
// 音乐原则：点「开始」就立刻播放，不做任何「先加载再开局」的等待。
(function () {
  const Game = {
    state: null,

    // config: { mode, bankKey, song, speed }
    start(config) {
      this._teardown();

      const cfg = config || {};
      const mode = cfg.mode || "single";
      const song = cfg.song || { id: "practice", name: "练习曲", duration: 60 };
      const speed = cfg.speed || 4;
      const bankKey = cfg.bankKey || "cet4";
      const duration = song.duration || 60;
      const interval = Math.max(280, 900 - speed * 60);   // 出块间隔 ms

      // 页面切换
      ["homePage", "songPage", "wrongPage", "resultPage"].forEach(id => this._el(id).classList.add("hidden"));
      this._el("gamePage").classList.remove("hidden");
      document.body.classList.add("playing");
      this._fitViewport();
      this._el("songNameEl").textContent =
        song.name + (mode === "single" ? " · 单人" : mode === "coop" ? " · 双人协作" : " · 双人竞技");

      const playArea = this._el("playArea");
      playArea.innerHTML = "";
      delete playArea.style.display;
      delete playArea.style.flexDirection;

      const state = {
        mode, bankKey, song, speed, duration, interval,
        config: cfg,
        players: [],
        life: 3,              // 协作共享
        totalMiss: 0,
        finished: false,
        spawnRAF: 0,
        music: null,
        musicHolders: null    // 正在答题、需要把音乐暂停住的玩家
      };
      this.state = state;
      state.musicHolders = new Set();

      // —— 玩家 / 分屏 ——
      if (mode === "single") {
        this._addPlayer(state, "玩家", playArea, ["a", "s", "d", "f"], ["A", "S", "D", "F"], 4, true);
      } else if (mode === "coop") {
        this._addPlayer(state, "双人协作", playArea, ["a", "s", "d", "f", "h", "j", "k", "l"],
          ["A", "S", "D", "F", "H", "J", "K", "L"], 8, true);
      } else {
        // 竞技：电脑左右分屏；触屏上下分屏（上方旋转 180°，面对面玩）
        const touch = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
        playArea.style.display = "flex";
        playArea.style.flexDirection = touch ? "column" : "row";
        const boxA = this._halfBox(playArea, touch ? "rotate(180deg)" : "");
        const boxB = this._halfBox(playArea, "");
        this._addPlayer(state, "玩家A", boxA, ["a", "s", "d", "f"], ["A", "S", "D", "F"], 4, false, touch ? "bottom" : "top");
        this._addPlayer(state, "玩家B", boxB, ["h", "j", "k", "l"], ["H", "J", "K", "L"], 4, false, touch ? "bottom" : "top");
        // 竞技的两侧不各自随机出块，改由统一调度器交替派发
        state.players.forEach(p => { p.engine.autoSpawn = false; });
      }

      // —— 音乐：立刻播放 ——
      this._playMusic(state, song);

      // —— 开局 ——
      state.players.forEach(p => p.engine.start());
      this._updateHud();
      if (mode === "versus") this._startVersusSpawn(state);
    },

    _el(id) { return document.getElementById(id); },

    _halfBox(playArea, transform) {
      const box = document.createElement("div");
      box.className = "play-area";
      box.style.flex = "1";
      box.style.position = "relative";
      if (transform) box.style.transform = transform;
      playArea.appendChild(box);
      return box;
    },

    _addPlayer(state, label, container, keyMap, keyLabels, trackCount, autoSpawn, statPos) {
      const engine = new window.PianoEngine(container, {
        keyMap, keyLabels, trackCount, autoSpawn,
        speed: state.speed * 80,
        interval: state.interval,
        duration: state.duration,
        onHit: () => this._updateHud(),
        onMiss: () => this._onMiss(label),
        onEnd: () => this._onPlayerEnd(label)
      });
      const p = { label, box: container, engine: engine, life: 3, dead: false, statEl: null };
      state.players.push(p);

      if (state.mode === "versus") {
        const stat = document.createElement("div");
        stat.className = "player-stat";
        if (statPos === "bottom") { stat.style.top = "auto"; stat.style.bottom = "calc(14% + 12px)"; }
        stat.textContent = label + " · 分数 0 · 复活 3";
        container.appendChild(stat);
        p.statEl = stat;
      }
      return p;
    },

    // ---------- 音乐 ----------
    // 点「开始」的手势里直接 play()：不预加载、不等待，被拦截就等下一次触碰自动重试
    _playMusic(state, song) {
      if (!song || !song.audioUrl) return;
      let audio;
      try {
        audio = new Audio(song.audioUrl);
      } catch (e) { return; }
      audio.preload = "auto";
      audio.setAttribute("playsinline", "");
      audio.volume = 1;
      state.music = audio;
      state.musicBlocked = false;
      audio.addEventListener("error", () => {
        console.warn("[音乐] 加载失败：", song.audioUrl);
      });
      audio.addEventListener("playing", () => { state.musicBlocked = false; });
      const tryPlay = () => {
        if (this.state !== state || !state.music) return;
        let p = null;
        try { p = audio.play(); } catch (e) { p = null; }
        if (p && p.catch) {
          p.catch(err => {
            if (err && err.name === "AbortError") return;   // 自己暂停导致的，不算拦截
            console.warn("[音乐] 播放被拦截：", err && err.name);
            state.musicBlocked = true;
          });
        }
      };
      tryPlay();
      // 被拦截后：下一次手指/按键就是新的用户手势，再试一次
      state.retryMusic = () => {
        if (this.state !== state) return;
        if (state.musicBlocked || (state.music && state.music.paused && !state.musicHolders.size)) tryPlay();
      };
      document.addEventListener("pointerdown", state.retryMusic, true);
      document.addEventListener("keydown", state.retryMusic, true);
    },

    _holdMusic(state, label) {
      const a = state.music;
      if (!a) return;
      state.musicHolders.add(label);
      try { a.pause(); } catch (e) {}
    },

    _releaseMusic(state, label) {
      const a = state.music;
      if (!a) return;
      state.musicHolders.delete(label);
      if (state.musicHolders.size) return;   // 还有人正在答题
      try {
        const p = a.play();
        if (p && p.catch) p.catch(() => { state.musicBlocked = true; });
      } catch (e) {}
    },

    // ---------- 出块调度（竞技） ----------
    _startVersusSpawn(state) {
      const per = Math.max(160, state.interval / 2);   // 全局每拍只给一侧
      let side = 0, acc = 0, last = performance.now();
      const tick = (now) => {
        if (this.state !== state || state.finished) return;
        acc += now - last;
        last = now;
        const alive = state.players.filter(p => !p.dead);
        while (acc >= per) {
          acc -= per;
          if (!alive.length) break;
          const p = alive.length === 1 ? alive[0] : alive[side++ % alive.length];
          if (p && p.engine.running && !p.engine.paused) p.engine.spawn();
        }
        state.spawnRAF = requestAnimationFrame(tick);
      };
      state.spawnRAF = requestAnimationFrame(tick);
    },

    // ---------- 分数 / 复活 ----------
    _updateHud() {
      const s = this.state;
      if (!s) return;
      const score = s.players.reduce((a, p) => a + p.engine.score, 0);
      const combo = s.players.reduce((a, p) => Math.max(a, p.engine.combo), 0);
      const life = s.mode === "coop" ? s.life : s.players.reduce((a, p) => Math.max(a, p.life), 0);
      this._el("scoreEl").textContent = score;
      this._el("comboEl").textContent = combo;
      this._el("lifeEl").textContent = life;
      s.players.forEach(p => {
        if (p.statEl) p.statEl.textContent = p.label + " · 分数 " + p.engine.score + " · 复活 " + p.life;
      });
    },

    _onMiss(label) {
      const s = this.state;
      if (!s || s.finished) return;
      const p = s.players.find(x => x.label === label);
      if (!p || p.dead || p.cardOpen) return;   // 同一个人同一时间只答一道题
      p.cardOpen = true;
      this._updateHud();

      const life = s.mode === "coop" ? s.life : p.life;
      if (life <= 0) {          // 没有复活机会了
        this._killPlayer(s, p);
        return;
      }

      // 只有失误方停下（竞技互不影响）；协作/单人整局暂停
      if (s.mode === "versus") p.engine.pause();
      else s.players.forEach(x => { if (!x.dead) x.engine.pause(); });
      this._holdMusic(s, label);

      const word = window.WordCard.pickWord(s.bankKey);
      const opts = s.mode === "versus" ? { mountEl: p.box } : {};
      window.WordCard.show(word, s.bankKey, label, opts).then(ok => {
        p.cardOpen = false;
        if (this.state !== s) return;
        s.totalMiss++;
        if (!ok) {
          if (s.mode === "coop") s.life--;
          else p.life--;
          window.Storage.addWrong(word);
        }
        this._updateHud();

        // 恢复：清掉判定线附近方块，避免刚回来就判失误
        if (s.mode === "versus") {
          if (!p.dead) { p.engine.clearDangerZone(); p.engine.resume(); }
        } else {
          s.players.forEach(x => { if (!x.dead) { x.engine.clearDangerZone(); x.engine.resume(); } });
        }
        this._releaseMusic(s, label);

        // 复活次数用完 → 出局
        const left = s.mode === "coop" ? s.life : p.life;
        if (left <= 0) this._killPlayer(s, p);
        else this._checkEnd(s);
      });
    },

    _killPlayer(s, p) {
      if (p.dead) return;
      p.dead = true;
      p.outOfLife = true;
      p.engine.stop();
      if (p.statEl) p.statEl.textContent = p.label + " · 出局";
      this._checkEnd(s);
    },

    _onPlayerEnd(label) {
      const s = this.state;
      if (!s) return;
      const p = s.players.find(x => x.label === label);
      if (!p) return;
      p.dead = true;           // 时间到，这局结束
      this._checkEnd(s);
    },

    _checkEnd(s) {
      if (s.finished) return;
      if (s.players.every(p => p.dead)) this._finish(s);
    },

    _finish(s) {
      if (s.finished) return;
      s.finished = true;
      if (s.spawnRAF) { cancelAnimationFrame(s.spawnRAF); s.spawnRAF = 0; }
      s.players.forEach(p => p.engine.stop());
      if (s.music) { try { s.music.pause(); s.music = null; } catch (e) {} }

      const totalScore = s.players.reduce((a, p) => a + p.engine.score, 0);

      // 没人因为复活次数用尽而出局 → 记为本曲通过
      const cleared = !s.players.some(p => p.outOfLife);
      if (cleared) window.Storage.setProgress(s.song.id, { passed: true, bestScore: totalScore });

      this._el("resultTitle").textContent = cleared ? "🎉 曲目完成" : "💥 曲目结束";
      this._el("resultScore").textContent = totalScore;
      const ul = this._el("resultDetail");
      ul.innerHTML = "";
      s.players.forEach(p => {
        const li = document.createElement("li");
        li.textContent = p.label + "：分数 " + p.engine.score +
          " · 最高连击 " + p.engine.maxCombo + " · 失误 " + p.engine.missCount;
        ul.appendChild(li);
      });

      this._el("gamePage").classList.add("hidden");
      this._el("resultPage").classList.remove("hidden");
      document.body.classList.remove("playing");
    },

    // ---------- 退出 / 清理 ----------
    quit() {
      this._teardown();
      const gp = this._el("gamePage");
      if (gp) gp.classList.add("hidden");
      const rp = this._el("resultPage");
      if (rp) rp.classList.add("hidden");
      const hp = this._el("homePage");
      if (hp) hp.classList.remove("hidden");
      document.body.classList.remove("playing");
    },

    _teardown() {
      const s = this.state;
      this.state = null;
      if (!s) return;
      if (s.spawnRAF) { cancelAnimationFrame(s.spawnRAF); s.spawnRAF = 0; }
      s.players.forEach(p => { try { p.engine.destroy(); } catch (e) {} });
      if (s.music) { try { s.music.pause(); } catch (e) {} s.music = null; }
      if (s.retryMusic) {
        document.removeEventListener("pointerdown", s.retryMusic, true);
        document.removeEventListener("keydown", s.retryMusic, true);
      }
    },

    // 手机：让弹奏页等于真实可视高度（地址栏/工具栏会让 100vh 偏大）
    _fitViewport() {
      const apply = () => {
        const vv = window.visualViewport;
        const h = vv && vv.height ? vv.height : window.innerHeight;
        document.documentElement.style.setProperty("--app-h", Math.round(h) + "px");
      };
      apply();
      window.addEventListener("resize", apply);
      if (window.visualViewport) window.visualViewport.addEventListener("resize", apply);
    }
  };

  window.Game = Game;
})();
