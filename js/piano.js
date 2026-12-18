// 钢琴块引擎：4 轨道下落、判定、命中/失误、复活后等重击+低速渐恢复
(function () {
  const COLORS = ["#FFD6E0", "#CDE7FF", "#FFF3C4", "#D4F4DD", "#E6D7FF", "#FFE0CC", "#C9F0E8", "#FFD9B3"];
  const TRACK_COUNT = 4;

  class PianoEngine {
    constructor(container, opts) {
      this.container = container;
      this.opts = opts;
      this.keyMap = (opts.keyMap || ["a","s","d","f"]).map(k => k.toLowerCase());
      this.keyLabels = (opts.keyLabels || this.keyMap.map(k => k.toUpperCase()));
      this.trackCount = opts.trackCount || this.keyMap.length || TRACK_COUNT;
      this.tracks = [];
      this.blocks = [];
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.missCount = 0;
      this.running = false;
      this.paused = false;
      this.startTime = 0;
      this.lastSpawn = 0;
      this.lastFrame = 0;
      this.elapsed = 0;
      // 复活后渐恢复
      this.speedScale = 1;
      this.accelerating = false;
      // 旋律谱面模式：关闭自动随机出块，改由外部按谱面 spawnAt 生成；固定速度保证音画同步
      this.autoSpawn = opts.autoSpawn !== false;
      this.steadySpeed = !!opts.steadySpeed;
      this.resumePending = false;     // 答题后等待玩家重击失误块
      this.pendingBlock = null;
      this.pendingTrack = null;
      this.lastMissBlock = null;
      this.lastMissTrack = null;
      this.pendingHint = null;
      this._buildTracks();
      this._bindInput();
    }

    _buildTracks() {
      this.container.innerHTML = "";
      const tracksEl = document.createElement("div");
      tracksEl.className = "tracks";
      for (let i = 0; i < this.trackCount; i++) {
        const t = document.createElement("div");
        t.className = "track";
        const key = document.createElement("div");
        key.className = "track-key";
        key.style.background = COLORS[i % COLORS.length];
        key.textContent = this.keyLabels[i] || "";
        key.dataset.track = i;
        t.appendChild(key);
        tracksEl.appendChild(t);
        this.tracks.push({ el: t, keyEl: key });
      }
      this.container.appendChild(tracksEl);
      const hitLine = document.createElement("div");
      hitLine.className = "hit-line";
      this.container.appendChild(hitLine);
    }

    _bindInput() {
      this._keyHandler = (e) => {
        if (!this.running) return;
        const k = (e.key || "").toLowerCase();
        const idx = this.keyMap.indexOf(k);
        if (idx >= 0) { this.press(idx); e.preventDefault(); }
      };
      window.addEventListener("keydown", this._keyHandler);
      this._touchHandler = (e) => {
        if (!this.running) return;
        const target = e.target.closest(".track-key");
        if (!target) return;
        this.press(+target.dataset.track);
      };
      this.container.addEventListener("pointerdown", this._touchHandler);
    }

    unbind() {
      window.removeEventListener("keydown", this._keyHandler);
      this.container.removeEventListener("pointerdown", this._touchHandler);
    }

    press(trackIdx) {
      // 答题后等待重击失误块
      if (this.resumePending) {
        if (trackIdx === this.pendingTrack) this._resumeFromPending();
        else {
          // 提示点错轨道
          const k = this.tracks[trackIdx].keyEl;
          k.style.boxShadow = "0 0 12px #f0a0b0";
          setTimeout(() => { if (!this.resumePending) k.style.boxShadow = ""; }, 200);
        }
        return;
      }
      if (this.paused) return;
      const key = this.tracks[trackIdx].keyEl;
      key.classList.add("pressed");
      setTimeout(() => key.classList.remove("pressed"), 80);
      const hitY = this.container.clientHeight * 0.86;
      const candidates = this.blocks.filter(b => b.track === trackIdx && !b.hit && !b.missed);
      let best = null, bestDist = Infinity;
      candidates.forEach(b => {
        const bottom = b.y + b.h;
        const dist = Math.abs(bottom - hitY);
        if (dist < bestDist) { bestDist = dist; best = b; }
      });
      const judgeWindow = this.container.clientHeight * 0.18;
      if (best && bestDist < judgeWindow) {
        // 命中后立即移除方块，不在界面上残留图案
        best.hit = true;
        best.el.remove();
        this.blocks = this.blocks.filter(b => b !== best);
        this.score += 10 + Math.floor(this.combo / 5) * 2;
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.opts.onHit && this.opts.onHit(this);
      } else {
        // 点空 = 失误
        this.lastMissBlock = null;
        this.lastMissTrack = trackIdx;
        this._miss();
      }
    }

    _miss() {
      this.combo = 0;
      this.missCount++;
      this.opts.onMiss && this.opts.onMiss(this);
    }

    _spawn(trackIdx) {
      const h = this.container.clientHeight;
      if (trackIdx == null) trackIdx = Math.floor(Math.random() * this.trackCount);
      trackIdx = ((trackIdx % this.trackCount) + this.trackCount) % this.trackCount;
      const blockH = h * 0.12;
      const el = document.createElement("div");
      el.className = "block";
      el.style.height = blockH + "px";
      el.style.background = COLORS[trackIdx % COLORS.length];
      el.style.top = (-blockH) + "px";
      this.tracks[trackIdx].el.appendChild(el);
      this.blocks.push({ track: trackIdx, y: -blockH, h: blockH, hit: false, missed: false, el });
    }

    // 旋律模式：按谱面在指定轨道生成方块
    spawnAt(trackIdx) {
      if (!this.running || this.paused) return;
      this._spawn(trackIdx);
    }

    // 方块从顶部落到判定线（底边到 86% 高度）所需秒数，用于音画同步预生成
    getTravelTime() {
      const h = this.container.clientHeight;
      const speed = (this.opts.speed || 1) * (this.speedScale || 1);
      return speed > 0 ? (h * 0.86) / speed : 0;
    }

    start() {
      this.running = true;
      this.paused = false;
      this.speedScale = 1;
      this.accelerating = false;
      this.startTime = performance.now();
      this.lastFrame = this.startTime;
      this.lastSpawn = 0;
      this._loop();
    }

    pause() { this.paused = true; }
    resume() { this.paused = false; this.lastFrame = performance.now(); this._loop(); }

    // 答题结束、恢复前调用：清掉判定点附近/已落入危险区的方块，保证恢复后方块离点击点有反应距离
    clearDangerZone(minGapRatio) {
      const h = this.container.clientHeight;
      const hitY = h * 0.86;              // 判定线位置
      let gap;
      if (minGapRatio != null) {
        gap = h * minGapRatio;
      } else {
        // 至少留约 1 秒的反应距离；高速时上限不超过 75% 屏高
        const speed = this.opts.speed || 0; // px/s
        gap = Math.min(h * 0.75, Math.max(h * 0.28, speed * 1.0));
      }
      this.blocks = this.blocks.filter(b => {
        if (b.hit) return true;
        const bottom = b.y + b.h;
        if (bottom > hitY - gap) { b.el.remove(); return false; }
        return true;
      });
    }

    // 答题完成后调用：暂停下落，高亮失误块，等待玩家重击
    enterResumePending() {
      this.resumePending = true;
      this.paused = true;
      this.pendingTrack = this.lastMissTrack;
      // 高亮失误块（漏弹时）
      if (this.lastMissBlock && this.lastMissBlock.el && this.lastMissBlock.el.parentNode) {
        this.pendingBlock = this.lastMissBlock;
        const hitY = this.container.clientHeight * 0.86;
        this.pendingBlock.y = hitY - this.pendingBlock.h - 8;
        this.pendingBlock.missed = false;
        this.pendingBlock.el.style.top = this.pendingBlock.y + "px";
        this.pendingBlock.el.style.opacity = 1;
        this.pendingBlock.el.style.boxShadow = "0 0 18px #f0a0b0";
        this.pendingBlock.el.style.border = "3px solid #f0a0b0";
      } else if (this.pendingTrack != null) {
        // 点错失误：高亮对应轨道键
        this.tracks[this.pendingTrack].keyEl.style.boxShadow = "0 0 18px #f0a0b0";
      }
      this._showPendingHint();
    }

    _showPendingHint() {
      if (this.pendingHint) this.pendingHint.remove();
      const hint = document.createElement("div");
      hint.style.cssText = "position:absolute;top:38%;left:50%;transform:translate(-50%,-50%);background:rgba(255,255,255,.92);padding:10px 18px;border-radius:14px;box-shadow:0 6px 18px rgba(150,150,200,.3);font-weight:600;color:#b35a72;z-index:6;text-align:center";
      const keyLbl = this.keyLabels[this.pendingTrack] || "该轨道";
      hint.innerHTML = `👉 点击高亮钢琴块 / 按 <b>${keyLbl}</b> 键继续<br><span style="font-size:12px;color:#8A8AA0;font-weight:400">将从慢速逐渐恢复</span>`;
      this.container.appendChild(hint);
      this.pendingHint = hint;
    }

    _resumeFromPending() {
      // 清除高亮与提示
      if (this.pendingHint) { this.pendingHint.remove(); this.pendingHint = null; }
      if (this.pendingBlock) { this.pendingBlock.el.remove(); this.pendingBlock = null; }
      if (this.pendingTrack != null) this.tracks[this.pendingTrack].keyEl.style.boxShadow = "";
      this.lastMissBlock = null;
      this.resumePending = false;
      // 从低速开始，3 秒内线性加速回正常；旋律模式保持匀速以维持同步
      if (this.steadySpeed) { this.speedScale = 1; this.accelerating = false; }
      else { this.speedScale = 0.3; this.accelerating = true; }
      this.paused = false;
      this.lastFrame = performance.now();
      this._loop();
      this.opts.onResumed && this.opts.onResumed(this);
    }

    // 供其他引擎在失误引擎恢复时一起低速恢复
    resumeWithAccel() {
      this.paused = false;
      this.speedScale = 0.3;
      this.accelerating = true;
      this.lastFrame = performance.now();
      this._loop();
    }

    _loop() {
      if (!this.running || this.paused) return;
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.elapsed = (now - this.startTime) / 1000;

      // 渐恢复加速（旋律模式固定速度，保证与音乐同步）
      if (this.steadySpeed) {
        this.speedScale = 1;
        this.accelerating = false;
      } else if (this.accelerating) {
        this.speedScale = Math.min(1, this.speedScale + dt / 3);
        if (this.speedScale >= 1) this.accelerating = false;
      }

      // 生成块（旋律模式由谱面驱动；暂停/等待重击时不生成）
      if (this.autoSpawn && now - this.startTime - this.lastSpawn > this.opts.density / Math.max(0.4, this.speedScale)) {
        this._spawn();
        this.lastSpawn = now - this.startTime;
      }

      const hitY = this.container.clientHeight * 0.86;
      this.blocks.forEach(b => {
        if (b.hit || b.missed) return;
        b.y += this.opts.speed * this.speedScale * dt;
        b.el.style.top = b.y + "px";
        if (b.y + b.h > hitY + this.container.clientHeight * 0.16) {
          b.missed = true;
          b.el.style.opacity = 0.3;
          this.lastMissBlock = b;
          this.lastMissTrack = b.track;
          this._miss();
        }
      });
      this.blocks = this.blocks.filter(b => {
        if (b.y > this.container.clientHeight + 50) { b.el.remove(); return false; }
        return true;
      });

      if (this.opts.duration && this.elapsed >= this.opts.duration) {
        this.running = false;
        this.blocks.forEach(b => b.el.remove());
        this.blocks = [];
        this.opts.onEnd && this.opts.onEnd(this);
        return;
      }
      requestAnimationFrame(() => this._loop());
    }

    stop() {
      this.running = false;
      this.blocks.forEach(b => b.el.remove());
      this.blocks = [];
      if (this.pendingHint) { this.pendingHint.remove(); this.pendingHint = null; }
    }
  }

  window.PianoEngine = PianoEngine;
})();
