// 钢琴块核心引擎（重写版）
// 一块弹奏区 = 若干轨道 + 下落的方块；只负责三件事：
//   1) 按固定间隔出方块   2) 判定点击（命中 / 失误）   3) 把结果回调给 game.js
(function () {
  const COLORS = ["#FFD6E0", "#CDE7FF", "#FFF3C4", "#D4F4DD", "#E6D7FF", "#FFE0CC", "#C9F0E8", "#D8F0FF"];

  function PianoEngine(container, opts) {
    opts = opts || {};
    this.container = container;
    this.opts = opts;
    this.trackCount = opts.trackCount || 4;
    this.keyMap = opts.keyMap || ["a", "s", "d", "f"];
    this.keyLabels = opts.keyLabels || ["A", "S", "D", "F"];
    this.speed = opts.speed || 320;          // 方块下落速度 px/秒
    this.interval = opts.interval || 600;    // 自动出块间隔 ms
    this.duration = opts.duration || 60;     // 曲子时长 s
    this.autoSpawn = opts.autoSpawn !== false;

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.missCount = 0;

    this.blocks = [];
    this.pointers = {};
    this.running = false;
    this.paused = false;
    this.elapsed = 0;

    this._spawnAcc = 0;
    this._last = 0;
    this._raf = 0;

    this._build();
    this._bindInput();
  }

  PianoEngine.prototype = {
    // ---------- 建界面 ----------
    _build() {
      this.container.innerHTML = "";
      const tracks = document.createElement("div");
      tracks.className = "tracks";
      this.tracks = [];
      for (let i = 0; i < this.trackCount; i++) {
        const t = document.createElement("div");
        t.className = "track";
        const key = document.createElement("div");
        key.className = "track-key";
        key.textContent = this.keyLabels[i] || "";
        t.appendChild(key);
        tracks.appendChild(t);
        this.tracks.push({ el: t, keyEl: key });
      }
      const line = document.createElement("div");
      line.className = "hit-line";
      this.container.appendChild(tracks);
      this.container.appendChild(line);
    },

    // ---------- 输入：鼠标 / 手指 / 键盘 ----------
    _bindInput() {
      this._onKeyDown = (e) => {
        if (!this.running || this.paused) return;
        const i = this.keyMap.indexOf((e.key || "").toLowerCase());
        if (i >= 0) { e.preventDefault(); this.press(i); }
      };
      window.addEventListener("keydown", this._onKeyDown);

      this._onDown = (e) => {
        if (!this.running || this.paused) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (this.pointers[e.pointerId] != null) return;   // 同一根手指重复上报
        const i = this._trackAt(e.clientX);
        if (i < 0) return;
        this.pointers[e.pointerId] = i;
        this.press(i);
      };
      this._onUp = (e) => { delete this.pointers[e.pointerId]; };

      if (window.PointerEvent) {
        this.container.addEventListener("pointerdown", this._onDown);
        this.container.addEventListener("pointerup", this._onUp);
        this.container.addEventListener("pointercancel", this._onUp);
        // 老浏览器退回 touch / mouse
      } else {
        this._onTouchStart = (e) => {
          if (!this.running || this.paused) return;
          const list = e.changedTouches || [];
          for (let i = 0; i < list.length; i++) this.press(this._trackAt(list[i].clientX));
        };
        this.container.addEventListener("touchstart", this._onTouchStart, { passive: true });
        this.container.addEventListener("mousedown", this._onDown);
        document.addEventListener("mouseup", this._onUp);
      }
    },

    _trackAt(clientX) {
      const r = this.container.getBoundingClientRect();
      if (!r.width) return -1;
      const x = clientX - r.left;
      if (x < 0 || x > r.width) return -1;
      const i = Math.floor(x / (r.width / this.trackCount));
      return Math.max(0, Math.min(this.trackCount - 1, i));
    },

    // ---------- 判定 ----------
    press(trackIdx) {
      if (!this.running || this.paused) return;
      if (trackIdx < 0) return;
      const t = this.tracks[trackIdx];
      if (t) {
        t.keyEl.classList.add("pressed");
        setTimeout(() => t.keyEl.classList.remove("pressed"), 80);
      }
      const h = this.container.clientHeight;
      const hitY = h * 0.86;      // 判定线
      const win = h * 0.18;       // 判定窗口（线上下各 9%）
      let best = null, bestDist = Infinity;
      for (let i = 0; i < this.blocks.length; i++) {
        const b = this.blocks[i];
        if (b.dead || b.track !== trackIdx) continue;
        const d = Math.abs(b.y + b.h - hitY);
        if (d < bestDist) { bestDist = d; best = b; }
      }
      if (best && bestDist <= win) {
        best.dead = true;
        if (best.el) best.el.remove();
        this.score += 10 + Math.floor(this.combo / 5) * 2;
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.opts.onHit && this.opts.onHit(this);
      } else {
        this._miss();
      }
    },

    _miss() {
      this.combo = 0;
      this.missCount++;
      this.opts.onMiss && this.opts.onMiss(this);
    },

    // ---------- 出块 ----------
    _canPlace(track, bh) {
      const gap = this.container.clientHeight * 0.02;
      for (let i = 0; i < this.blocks.length; i++) {
        const b = this.blocks[i];
        if (b.dead || b.track !== track) continue;
        // 新块占位区间 [-bh, 0]
        if (b.y + b.h + gap > -bh && b.y - gap < 0) return false;
      }
      return true;
    },

    spawn(trackIdx) {
      if (!this.running) return;
      const h = this.container.clientHeight;
      const bh = h * 0.12;
      let track = trackIdx;
      if (track == null) {
        const free = [];
        for (let i = 0; i < this.trackCount; i++) if (this._canPlace(i, bh)) free.push(i);
        if (!free.length) return;
        track = free[Math.random() * free.length | 0];
      }
      if (!this._canPlace(track, bh)) return;
      const el = document.createElement("div");
      el.className = "block";
      el.style.height = bh + "px";
      el.style.top = (-bh) + "px";
      el.style.background = COLORS[track % COLORS.length];
      this.tracks[track].el.appendChild(el);
      this.blocks.push({ track: track, y: -bh, h: bh, dead: false, missed: false, el: el });
    },

    // ---------- 主循环 ----------
    start() {
      if (this.running) return;
      this.running = true;
      this.paused = false;
      this._last = performance.now();
      this._tick = this._tick || ((now) => this._frame(now));
      this._raf = requestAnimationFrame(this._tick);
    },

    _frame(now) {
      if (!this.running) return;
      const dt = Math.min(0.05, Math.max(0, (now - this._last) / 1000));
      this._last = now;
      if (!this.paused) this._step(dt);
      if (this.running) this._raf = requestAnimationFrame(this._tick);
    },

    _step(dt) {
      this.elapsed += dt;
      const h = this.container.clientHeight;
      const hitY = h * 0.86;

      for (let i = 0; i < this.blocks.length; i++) {
        const b = this.blocks[i];
        if (b.dead) continue;
        b.y += this.speed * dt;
        b.el.style.top = b.y + "px";
        if (!b.missed && b.y + b.h > hitY + h * 0.16) {
          b.missed = true;
          b.el.style.opacity = 0.3;
          this._miss();
          if (this.paused) return;   // 失误可能已经触发答题暂停
        }
      }
      this.blocks = this.blocks.filter(b => {
        if (b.dead) return false;
        if (b.missed && b.y > h) { b.el.remove(); return false; }
        return true;
      });

      if (this.autoSpawn) {
        this._spawnAcc += dt * 1000;
        while (this._spawnAcc >= this.interval) {
          this._spawnAcc -= this.interval;
          this.spawn();
        }
      }

      if (this.elapsed >= this.duration) this._end();
    },

    _end() {
      if (!this.running) return;
      this.stop();
      this.opts.onEnd && this.opts.onEnd(this);
    },

    // ---------- 控制 ----------
    pause() { this.paused = true; },
    resume() {
      if (!this.running) return;
      this.paused = false;
      this._last = performance.now();
    },
    stop() {
      this.running = false;
      this.paused = false;
      if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    },

    // 答题结束后清掉判定线附近及已落下的方块，避免刚恢复就判失误
    clearDangerZone() {
      const h = this.container.clientHeight;
      const limit = h * 0.86 - h * 0.1;
      this.blocks = this.blocks.filter(b => {
        if (b.dead) { if (b.el) b.el.remove(); return false; }
        if (b.y + b.h > limit) { if (b.el) b.el.remove(); return false; }
        return true;
      });
    },

    destroy() {
      this.stop();
      window.removeEventListener("keydown", this._onKeyDown);
      if (window.PointerEvent) {
        this.container.removeEventListener("pointerdown", this._onDown);
        this.container.removeEventListener("pointerup", this._onUp);
        this.container.removeEventListener("pointercancel", this._onUp);
      } else {
        this.container.removeEventListener("touchstart", this._onTouchStart);
        this.container.removeEventListener("mousedown", this._onDown);
        document.removeEventListener("mouseup", this._onUp);
      }
      this.blocks.forEach(b => { if (b.el) b.el.remove(); });
      this.blocks = [];
    }
  };

  window.PianoEngine = PianoEngine;
})();
