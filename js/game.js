// 游戏主控：启动一局、复活流程、结算
(function () {
  const Game = {
    state: null,

    start(config) {
      // config: { mode, bankKey, song, speed, onExit }
      // 上一次对局没有正常退出（重复点「开始」）时先静默清掉，避免两局共用同一个音频元素互相打断
      if (this.state) {
        const old = this.state;
        try { old.players.forEach(p => p.engine.stop()); } catch (e) {}
        if (old.spawnRAF) { cancelAnimationFrame(old.spawnRAF); old.spawnRAF = 0; }
        old.audio = null;
        this.state = null;
      }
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
      document.body.classList.add("playing");
      this._fitViewport();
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
        audioIntent: false,   // 已经请求过正式播放（用于解除手势解锁的暂停动作）
        audioActive: false,   // 音乐确实在播放
        audioReloaded: false, // 播放失败后是否已经重新加载过一次音频
        audioSwapped: false,  // 当前曲目不可用时是否已自动切换过
        audioHolders: null,   // 正在答题、把音乐暂停住的玩家
        config
      };
      this.state = state;

      const buildPlayer = (label, container, keyMap, keyLabels, trackCount, statPos) => {
        const eng = new window.PianoEngine(container, {
          speed: speed * 80,
          density,
          duration,
          keyMap,
          keyLabels,
          trackCount,
          onHit: (e) => this._updateStats(),
          onMiss: (e) => this._onMiss(label, e),
          onEnd: (e) => this._onPlayerEnd(label, e)
        });
        const p = { label, engine: eng, life: mode === "coop" ? null : lifePerPlayer, finished: false, container };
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
        // 电脑（鼠标/pointer:fine）左右分屏；平板/手机（触摸设备 pointer:coarse）上下两头、上方旋转180°面对面
        const isTouchDevice = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
        playArea.style.display = "flex";
        playArea.style.flexDirection = isTouchDevice ? "column" : "row";
        const p1Wrap = document.createElement("div");
        p1Wrap.className = "play-area";
        p1Wrap.style.flex = "1";
        p1Wrap.style.position = "relative";
        const p2Wrap = document.createElement("div");
        p2Wrap.className = "play-area";
        p2Wrap.style.flex = "1";
        p2Wrap.style.position = "relative";
        if (isTouchDevice) p1Wrap.style.transform = "rotate(180deg)";
        playArea.appendChild(p1Wrap);
        playArea.appendChild(p2Wrap);
        const statPos = isTouchDevice ? "bottom" : "top";
        buildPlayer("玩家A", p1Wrap, ["a","s","d","f"], ["A","S","D","F"], 4, statPos);
        buildPlayer("玩家B", p2Wrap, ["h","j","k","l"], ["H","J","K","L"], 4, statPos);
        // 竞技：关闭两侧各自独立的随机出块，改由统一调度器交替出块（避免两边同时需要点击）
        state.players.forEach(p => { p.engine.autoSpawn = false; });
      }

      // 准备音频（作为背景音乐；页面打开时已在 AppAudio.cache 里预加载，这里直接复用）
      if (song.audioUrl) {
        try {
          const cached = window.AppAudio && window.AppAudio.cache && window.AppAudio.cache[song.audioUrl];
          if (cached) {
            state.audio = cached;
            // 上一次加载失败（GitHub Pages 偶尔会掐断连接）时重新拉一次，否则这个元素会一直是错误状态
            try {
              if (cached.error || cached.networkState === 3) cached.load();
            } catch (e) {}
            if (!cached._mpbErrBound) {
              cached._mpbErrBound = true;
              cached.addEventListener("error", () => {
                const err = cached.error;
                console.warn("[音乐] 加载失败 code=", err && err.code, "url=", song.audioUrl);
                // 这首曲目在线上拉不下来/格式不支持：自动换一首能播的
                if (this.state && this.state.audio === cached) this._swapToPlayableAudio();
              });
            }
          } else {
            state.audio = new Audio(song.audioUrl);
            state.audio.preload = "auto";
            // 音频文件 404 / 格式不支持时打到控制台，便于排查
            state.audio.addEventListener("error", () => {
              const err = state.audio && state.audio.error;
              console.warn("[音乐] 加载失败 code=", err && err.code, "url=", song.audioUrl);
            });
          }
          state.audio.setAttribute("playsinline", "");
        } catch (e) {}
      }
      // 此刻仍在用户点击「开始」的手势里，直接起播并开局
      const startAll = () => {
        state.players.forEach(p => p.engine.start());
        this._updateStats();
        // 竞技：启动两侧交替出块调度器
        if (state.mode === "versus") this._startAlternatingSpawn(state);
      };
      this._startMusic(startAll);
    },

    // 双人竞技：两侧共用一个「交替出块」调度器——每个节拍只给一侧生成方块，
    // 两侧交替（A、B、A、B…）相位错开，避免同一时刻两边都要点。
    _startAlternatingSpawn(s) {
      if (!s || s.spawnRAF) return;
      const baseDensity = Math.max(280, 900 - s.speed * 60);
      const interval = Math.max(160, baseDensity / 2); // 全局每拍只出一侧 → 每侧约 baseDensity
      let acc = 0;
      let side = 0;
      let last = performance.now();
      const tick = () => {
        if (this.state !== s || s.spawnStopped) return;
        const now = performance.now();
        acc += now - last;
        last = now;
        // 只剩一侧活跃玩家时只给他出块；否则两侧交替
        const alive = s.players.filter(p => !p.finished);
        while (acc >= interval) {
          acc -= interval;
          let p;
          if (alive.length <= 1) {
            p = alive[0];
          } else {
            p = s.players[side % s.players.length];
            side++;
          }
          if (p && !p.finished && p.engine.running && !p.engine.paused) {
            p.engine._spawn();
          }
        }
        s.spawnRAF = requestAnimationFrame(tick);
      };
      tick();
    },

    // 在「开始」点击手势里直接起播音乐，然后开局。
    // 页面打开时音频已预加载，所以不需要「先静音解锁、稍后再 play」那套两次播放，
    // 那样两次 play/pause 会互相打断，浏览器会报 AbortError 并且真的没声音。
    _startMusic(onReady) {
      const s = this.state;
      let begun = false;
      const begin = () => {
        if (begun) return;
        begun = true;
        this._loadingOverlay(false);
        onReady();
      };
      if (!s || !s.audio) { begin(); return; }
      const a = s.audio;
      s.audioIntent = true;
      try {
        a.volume = 1;
        a.currentTime = 0;   // 从头开始；只 seek 不 pause，避免打断正在进行的 play()
      } catch (e) {}
      this._loadingOverlay(true, "正在加载音乐…");
      let ret = null;
      try { ret = a.play(); } catch (e) {
        console.warn("[音乐] play() 抛错：", e && e.name, e && e.message);
        ret = null;
      }
      if (ret && ret.then) {
        ret.then(() => { s.audioActive = true; begin(); }, (err) => {
          // 自己主动暂停（答题）导致的 AbortError 不算被拦截
          if (err && err.name === "AbortError") { begin(); return; }
          console.warn("[音乐] 播放被拒绝：", err && err.name, err && err.message, "url=", s.song && s.song.audioUrl);
          s.audioActive = false;
          // 这首曲目本身没拉到/解不了码（线上偶发）：直接换一首能播的
          if (err && err.name === "NotSupportedError" && this._swapToPlayableAudio()) { begin(); return; }
          // 被拦截时等下一次触碰（新的用户手势）自动重试，不吃掉开局
          this._retryAudioOnGesture();
          // 加载中断/格式错误：重新拉一次再试
          if (!s.audioReloaded) {
            s.audioReloaded = true;
            setTimeout(() => {
              if (this.state !== s || !s.audio) return;
              try { s.audio.load(); } catch (e) {}
              this._startAudio();
            }, 800);
          }
          begin();
        });
      } else { s.audioActive = true; begin(); }
      // 兜底：play() 迟迟不返回也不让游戏卡在「正在加载音乐…」
      setTimeout(begin, 3000);
    },

    // 当前曲目加载/解码失败时，自动换成另一首「预加载里已就绪且没报错」的曲目，
    // 保证线上（GitHub Pages 偶发断连）也一定有背景音乐
    _altAudioUrl() {
      const s = this.state;
      const cache = (window.AppAudio && window.AppAudio.cache) || {};
      const cur = s && s.song && s.song.audioUrl;
      const keys = Object.keys(cache);
      for (let i = 0; i < keys.length; i++) {
        const u = keys[i];
        if (u === cur) continue;
        const el = cache[u];
        if (el && !el.error && el.networkState !== 3 && el.readyState >= 2) return u;
      }
      return null;
    },

    _swapToPlayableAudio() {
      const s = this.state;
      if (!s || s.audioSwapped) return false;
      const url = this._altAudioUrl();
      if (!url) return false;
      s.audioSwapped = true;
      const el = window.AppAudio.cache[url];
      s.audio = el;
      s.audioIntent = true;
      try { el.currentTime = 0; el.volume = 1; } catch (e) {}
      console.warn("[音乐] 当前曲目不可用，已自动切换为：", url);
      this._startAudio();
      return true;
    },

    // 正式起播：成功才算「音乐在跑」；失败则等下一次触碰自动重试（不打扰玩家）
    _startAudio(onFail) {
      const s = this.state;
      if (!s || !s.audio) return;
      s.audioIntent = true;
      let ret = null;
      try { ret = s.audio.play(); } catch (e) {
        console.warn("[音乐] play() 抛错：", e && e.name, e && e.message);
        ret = null;
      }
      if (ret && ret.then) {
        ret.then(() => {
          s.audioActive = true;
        }, (err) => {
          // 自己主动暂停（答题暂停音乐）导致的 AbortError 不算被拦截
          if (err && err.name === "AbortError") return;
          // 曲目本身不可用时换一首
          if (err && err.name === "NotSupportedError" && this._swapToPlayableAudio()) return;
          console.warn("[音乐] 播放被拒绝：", err && err.name, err && err.message, "url=", s.song && s.song.audioUrl);
          s.audioActive = false;
          this._retryAudioOnGesture();
          onFail && onFail();
        });
      } else {
        s.audioActive = true;
      }
    },

    // 手机浏览器拦截播放时：下一次触碰就是新的手势，自动重试起播
    _retryAudioOnGesture() {
      const s = this.state;
      if (!s || s.audioRetryHandler) return;
      const retry = () => {
        const cur = this.state;
        if (!cur || cur.audioActive) return;
        this._startAudio();
      };
      document.addEventListener("pointerdown", retry, true);
      document.addEventListener("touchstart", retry, true);
      document.addEventListener("keydown", retry, true);
      s.audioRetryHandler = retry;
    },

    // 答题时暂停音乐：按玩家登记，避免两人同时答题时先答完的一方把音乐放起来
    _holdAudio(label) {
      const s = this.state;
      if (!s || !s.audio) return false;
      s.audioHolders = s.audioHolders || new Set();
      s.audioHolders.add(label);
      try { if (!s.audio.paused) s.audio.pause(); } catch (e) {}
      return true;
    },

    // 答题结束恢复音乐：仍有玩家在答题就保持暂停；在点击「开始」的手势里起播才不会被拦截
    _releaseAudio(label) {
      const s = this.state;
      if (!s || !s.audio || !s.audioHolders || !s.audioHolders.has(label)) return;
      s.audioHolders.delete(label);
      if (s.audioHolders.size) return;
      if (!s.audioIntent && !s.audioActive) return;
      this._startAudio();
    },

    // 让弹奏页高度等于「真实可视高度」：手机浏览器地址栏/底部工具栏会让 100vh 偏大，
    // 上下分屏时下面那一半的琴键会被裁到屏幕外，表现为那一边根本点不到
    _fitViewport() {
      const apply = () => {
        const vv = window.visualViewport;
        const h = Math.round((vv && vv.height) || window.innerHeight || 0);
        if (h > 0) document.documentElement.style.setProperty("--app-h", h + "px");
      };
      apply();
      if (this._vhBound) return;
      this._vhBound = true;
      window.addEventListener("resize", apply);
      window.addEventListener("orientationchange", apply);
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", apply);
        window.visualViewport.addEventListener("scroll", apply);
      }
    },

    // 分析/加载遮罩
    _loadingOverlay(show, text) {
      const playArea = document.getElementById("playArea");
      if (!playArea) return;
      let el = document.getElementById("melodyLoad");
      if (show) {
        if (!el) {
          el = document.createElement("div");
          el.id = "melodyLoad";
          el.style.cssText = "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.78);z-index:30;font-weight:700;color:#6a4a9a;font-size:15px;text-align:center;padding:20px";
          playArea.appendChild(el);
        }
        el.textContent = text || "加载中…";
      } else if (el) {
        el.remove();
      }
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
      // 选单词期间音乐保持暂停（按玩家登记，两人同时答题时不会互相抢着放）
      this._holdAudio(label);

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
        this._releaseAudio(label);
      });
    },

    _onPlayerEnd(label, engine) {
      const p = this.state.players.find(p => p.label === label);
      p.finished = true;
      this._checkAllEnd();
    },

    _checkAllEnd() {
      const s = this.state;
      if (s.players.every(p => p.finished)) {
        s.spawnStopped = true;
        if (s.spawnRAF) { cancelAnimationFrame(s.spawnRAF); s.spawnRAF = 0; }
        if (s.audio) { s.audio.pause(); s.audio = null; }
        this._showResult();
      }
    },

    _showResult() {
      const s = this.state;
      document.getElementById("gamePage").classList.add("hidden");
      document.getElementById("resultPage").classList.remove("hidden");
      document.body.classList.remove("playing");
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
      s.spawnStopped = true;
      if (s.spawnRAF) { cancelAnimationFrame(s.spawnRAF); s.spawnRAF = 0; }
      s.players.forEach(p => { p.engine.unbind(); p.engine.stop(); });
      if (s.audio) { s.audio.pause(); s.audio = null; }
      if (s.audioRetryHandler) {
        document.removeEventListener("pointerdown", s.audioRetryHandler, true);
        document.removeEventListener("touchstart", s.audioRetryHandler, true);
        s.audioRetryHandler = null;
      }
      this.state = null;
      document.body.classList.remove("playing");
      document.getElementById("gamePage").classList.add("hidden");
      document.getElementById("homePage").classList.remove("hidden");
    }
  };
  window.Game = Game;
})();