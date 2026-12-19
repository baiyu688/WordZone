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
        audioHolders: null,   // 正在答题、把音乐暂停住的玩家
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
      }

      // 准备音频（旋律模式下作为出块与音画同步的时间基准）
      if (song.audioUrl) {
        try {
          state.audio = new Audio(song.audioUrl);
          state.audio.preload = "auto";
          state.audio.setAttribute("playsinline", "");
          // 音频文件 404 / 格式不支持时给出可见提示，便于判断是「没文件」还是「被拦截」
          state.audio.addEventListener("error", () => {
            const err = state.audio && state.audio.error;
            console.warn("[音乐] 加载失败 code=", err && err.code, "url=", song.audioUrl);
            this._setMusicState(false, "🔇 音乐加载失败");
          });
        } catch (e) {}
      }
      // 此刻还在用户点击「开始」的手势里：先静音解锁一次。
      // 手机浏览器只允许在手势内起播，等旋律分析完（fetch + 解码，数秒后）再 play
      // 就会被拦截，表现就是「音乐有时有、有时没有」。
      this._unlockAudio(state);

      const startAll = () => {
        state.players.forEach(p => p.engine.start());
        this._updateStats();
      };

      // 备用：无法跟随旋律时，切回随机出块（引擎默认 autoSpawn=true / steadySpeed=false）
      const fallbackRandom = (reason) => {
        if (reason) console.warn("改为随机出块：", reason);
        this._stopMelody();
        state.melodyMode = false;
        state.pattern = null;
        state.players.forEach(p => { p.engine.autoSpawn = true; p.engine.steadySpeed = false; });
      };
      state.fallbackRandom = fallbackRandom;

      const startRandom = (reason) => {
        fallbackRandom(reason);
        this._startWhenAudioReady(startAll);
      };

      if (state.audio && window.Melody && song.audioUrl) {
        // 分析歌曲旋律，按节拍/音高生成谱面后按谱面出块
        this._loadingOverlay(true, "正在分析旋律…");
        let settled = false;
        // 备用①：分析长时间无结果（解码卡住/静默）直接随机出块
        const analyzeTimer = setTimeout(() => {
          if (settled || this.state !== state) return;
          settled = true;
          startRandom("旋律分析超时");
        }, 12000);

        window.Melody.analyze(song.audioUrl)
          .then(pattern => {
            if (this.state !== state || settled) return;
            clearTimeout(analyzeTimer);
            // 备用②：识别出的谱面太少，视为无法识别旋律 → 随机
            if (!pattern || pattern.length < 4) {
              settled = true;
              startRandom("谱面过少，无法识别旋律");
              return;
            }
            settled = true;
            state.melodyMode = true;
            state.pattern = pattern;
            state.players.forEach(p => { p.engine.autoSpawn = false; p.engine.steadySpeed = true; });
            // 先把音乐缓冲到位再开局，避免开局没声音或播一下就断
            this._startWhenAudioReady(() => {
              startAll();
              this._startMelody(pattern);
            }, () => {
              // 备用③：音频无法播放时旋律时钟不走 → 自动切随机
              if (this.state !== state) return;
              fallbackRandom("音频无法播放");
            });
          })
          .catch(err => {
            if (this.state !== state || settled) return;
            settled = true;
            clearTimeout(analyzeTimer);
            startRandom("旋律分析失败：" + ((err && err.message) || err));
          });
      } else {
        // 无音乐/浏览器不支持时，直接随机出块
        this._startWhenAudioReady(startAll);
      }
    },

    // 等音乐缓冲好再开局：显示「正在加载音乐…」，就绪后起播并回调
    _startWhenAudioReady(onReady, onAudioFail) {
      if (!this.state || !this.state.audio) { this._loadingOverlay(false); onReady(); return; }
      this._loadingOverlay(true, "正在加载音乐…");
      this._ensureAudioReady().then(() => {
        if (!this.state) return;
        this._loadingOverlay(false);
        this._startAudio(onAudioFail);
        onReady();
      });
    },

    // 等待音频缓冲到「可连续播放」（整首缓冲完或浏览器判定 canplaythrough），
    // 超时则用当前已缓冲的部分继续，保证不会一直卡在加载页
    _ensureAudioReady(timeout) {
      const s = this.state;
      const audio = s && s.audio;
      if (!audio) return Promise.resolve(false);
      const bufferedEnough = () => {
        try {
          const d = audio.duration;
          if (!isFinite(d) || d <= 0) return false;
          for (let i = 0; i < audio.buffered.length; i++) {
            if (audio.buffered.end(i) >= d - 0.5) return true;
          }
        } catch (e) {}
        return false;
      };
      if (bufferedEnough() || audio.readyState >= 4) return Promise.resolve(true);
      return new Promise(resolve => {
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          audio.removeEventListener("canplaythrough", onReady);
          audio.removeEventListener("progress", onReady);
          audio.removeEventListener("error", onError);
          resolve(ok);
        };
        const onReady = () => { if (bufferedEnough() || audio.readyState >= 3) finish(true); };
        const onError = () => finish(false);
        const timer = setTimeout(() => finish(audio.readyState >= 2), timeout || 12000);
        audio.addEventListener("canplaythrough", onReady);
        audio.addEventListener("progress", onReady);
        audio.addEventListener("error", onError);
      });
    },

    // 借用「开始」点击手势先静音起播一次再暂停：解锁后异步 play() 才不会被手机浏览器拦截
    _unlockAudio(state) {
      const audio = state.audio;
      if (!audio) return;
      const restore = () => { try { audio.volume = 1; } catch (e) {} };
      try {
        audio.volume = 0;
        const ret = audio.play();
        const done = () => {
          // 旋律分析比解锁更快时，游戏可能已经在放了，此时不能再暂停
          if (state.audioIntent) { restore(); return; }
          try { audio.pause(); audio.currentTime = 0; } catch (e) {}
          restore();
        };
        if (ret && ret.then) {
          ret.then(done, (err) => {
            console.warn("[音乐] 手势解锁失败：", err && err.name, err && err.message);
            restore();
          });
        } else done();
        // 兜底：play() 的 Promise 迟迟不返回时也不能让音量一直停在 0（否则整局没有声音）
        setTimeout(restore, 1500);
      } catch (e) { restore(); }
    },

    // 正式起播：成功才算「音乐在跑」；失败给出提示，并等下一次触碰自动重试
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
          this._setMusicState(true);
        }, (err) => {
          console.warn("[音乐] 播放被拒绝：", err && err.name, err && err.message, "url=", s.song && s.song.audioUrl);
          s.audioActive = false;
          this._setMusicState(false);
          this._retryAudioOnGesture();
          onFail && onFail();
        });
      } else {
        s.audioActive = true;
        this._setMusicState(true);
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
      s.audioRetryHandler = retry;
    },

    // 游戏页头部的音乐状态提示：正常时隐藏，被拦截/加载失败时显示可点击的「开音乐」
    _setMusicState(ok, text) {
      const songEl = document.getElementById("songNameEl");
      if (!songEl || !songEl.parentNode) return;
      let chip = document.getElementById("musicChip");
      if (!chip) {
        chip = document.createElement("button");
        chip.id = "musicChip";
        chip.type = "button";
        chip.className = "music-chip";
        chip.addEventListener("click", () => {
          this._startAudio(() => this._setMusicState(false));
        });
        songEl.parentNode.insertBefore(chip, songEl);
      }
      chip.style.display = ok ? "none" : "inline-block";
      if (!ok) chip.textContent = text || "🔇 点此开音乐";
    },

    // 答题时暂停音乐：按玩家登记，避免两人同时答题时先答完的一方把音乐放起来
    _holdAudio(label) {
      const s = this.state;
      if (!s || !s.audio || !s.audioActive) return false;
      // 竞技模式永不暂停音乐：旋律模式下音乐是两边共用的出块时钟，
      // 一方答题就暂停会让另一方等不到新方块、被迫连判失误 → 两人都卡在弹题里。
      // 这里只暂停失误方自己的引擎即可。
      if (s.mode === "versus") return false;
      s.audioHolders = s.audioHolders || new Set();
      s.audioHolders.add(label);
      s.audio.pause();
      return true;
    },

    // 答题结束恢复音乐：仍有玩家在答题就保持暂停
    _releaseAudio(label) {
      const s = this.state;
      if (!s || !s.audio || !s.audioHolders || !s.audioHolders.has(label)) return;
      s.audioHolders.delete(label);
      if (s.audioHolders.size) return;
      if (!s.audioActive) return;
      // 在点击「开始」的手势里起播才不会被拦截
      this._startAudio(() => {
        // 仍被拦截时旋律时钟走不动 → 回退随机出块，避免整局卡死
        if (s.melodyMode && s.fallbackRandom) s.fallbackRandom("音乐恢复失败");
      });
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

    // 旋律调度：按谱面时间提前 travelTime 生成方块，使方块到达判定线时刚好是音符时刻
    _startMelody(pattern) {
      const s = this.state;
      s.melodyRunning = true;
      const sched = s.players.map(p => ({ engine: p.engine, idx: 0 }));
      const tick = () => {
        if (!s.melodyRunning || !s.audio) return;
        const t = s.audio.currentTime;
        sched.forEach((sc, i) => {
          const p = s.players[i];
          if (p.finished) return;
          const travel = sc.engine.getTravelTime();
          while (sc.idx < pattern.length && pattern[sc.idx].t - travel <= t) {
            const b = pattern[sc.idx];
            const track = Math.min(sc.engine.trackCount - 1, Math.floor((b.track / 4) * sc.engine.trackCount));
            sc.engine.spawnAt(track);
            sc.idx++;
          }
        });
        s.melodyRAF = requestAnimationFrame(tick);
      };
      tick();
    },

    _stopMelody() {
      const s = this.state;
      if (!s) return;
      s.melodyRunning = false;
      if (s.melodyRAF) { cancelAnimationFrame(s.melodyRAF); s.melodyRAF = 0; }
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
      // 答题期间暂停音乐（旋律模式下音频就是出块时钟）；按玩家登记，
      // 两人同时答题时谁先答完都不会把音乐抢着放起来
      const audioHeld = this._holdAudio(label);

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
        if (audioHeld) this._releaseAudio(label);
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
        this._stopMelody();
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
      this._stopMelody();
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