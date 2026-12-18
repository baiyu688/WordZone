// 旋律谱面接口：把一首歌解码成「节拍 + 音高轨道」的方块谱面
// 优先离线分析整首音频（精确、可按到达时间预生成），供钢琴块引擎按旋律出块。
// 分析失败时由 game.js 回退为原来的随机出块逻辑（不改动原板块）。
(function () {
  // 用于估计音高的频率范围（Hz）
  const FREQ_LO = 60, FREQ_HI = 4000;

  // 就地 radix-2 FFT
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let tr = re[i]; re[i] = re[j]; re[j] = tr;
        let ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len;
      const wRe = Math.cos(ang), wIm = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let curRe = 1, curIm = 0;
        for (let k = 0; k < half; k++) {
          const aRe = re[i + k], aIm = im[i + k];
          const bRe = re[i + k + half], bIm = im[i + k + half];
          const vRe = bRe * curRe - bIm * curIm;
          const vIm = bRe * curIm + bIm * curRe;
          re[i + k] = aRe + vRe;
          im[i + k] = aIm + vIm;
          re[i + k + half] = aRe - vRe;
          im[i + k + half] = aIm - vIm;
          const nRe = curRe * wRe - curIm * wIm;
          curIm = curRe * wIm + curIm * wRe;
          curRe = nRe;
        }
      }
    }
  }

  // 多声道混成单声道，并（可选）线性重采样到较低采样率以提速
  function toMono(channels, sr, targetSr) {
    const n = channels[0].length;
    const mono = new Float32Array(n);
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      for (let i = 0; i < n; i++) mono[i] += ch[i];
    }
    const g = 1 / channels.length;
    for (let i = 0; i < n; i++) mono[i] *= g;

    if (sr <= targetSr) return { data: mono, sr: sr };
    const ratio = sr / targetSr;
    const outLen = Math.floor(n / ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const i0 = pos | 0;
      const frac = pos - i0;
      const a = mono[i0] || 0;
      const b = mono[i0 + 1] != null ? mono[i0 + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return { data: out, sr: targetSr };
  }

  // 对单声道 PCM 做节拍/音高分析，返回 [{t: 秒, track: 0..3}]
  function analyzeSamples(samples, sr, opts) {
    opts = opts || {};
    const frameSize = opts.frameSize || 1024;
    const hop = opts.hop || (frameSize >> 1);
    const minGap = opts.minGap != null ? opts.minGap : 0.2; // 相邻节拍最小间隔（秒）
    const half = frameSize >> 1;

    // Hann 窗
    const win = new Float32Array(frameSize);
    for (let i = 0; i < frameSize; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (frameSize - 1));

    const loK = Math.max(1, Math.min(half - 2, Math.round(FREQ_LO * frameSize / sr)));
    const hiK = Math.max(loK + 1, Math.min(half - 1, Math.round(FREQ_HI * frameSize / sr)));

    const total = samples.length;
    if (total < frameSize) return [];
    const nFrames = Math.floor((total - frameSize) / hop) + 1;

    const flux = new Float32Array(nFrames);
    const peakFreq = new Float32Array(nFrames);
    const prevMag = new Float32Array(half);
    const re = new Float32Array(frameSize);
    const im = new Float32Array(frameSize);

    for (let f = 0; f < nFrames; f++) {
      const off = f * hop;
      for (let i = 0; i < frameSize; i++) { re[i] = samples[off + i] * win[i]; im[i] = 0; }
      fft(re, im);

      // 谱通量（起音强度）
      let fl = 0;
      for (let k = 1; k < half; k++) {
        const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        const d = mag - prevMag[k];
        if (d > 0) fl += d;
        prevMag[k] = mag;
      }
      flux[f] = fl;

      // 该帧能量最强的频点（近似音高）
      let pk = loK, pm = 0;
      for (let k = loK; k < hiK; k++) {
        const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
        if (mag > pm) { pm = mag; pk = k; }
      }
      peakFreq[f] = pk * sr / frameSize;
    }

    // 自适应阈值找起音峰
    let globalMax = 0;
    for (let f = 0; f < nFrames; f++) if (flux[f] > globalMax) globalMax = flux[f];
    if (globalMax <= 0) return [];

    const winR = opts.localWindow || 12;
    const raw = [];
    let lastT = -1e9;
    for (let f = 1; f < nFrames - 1; f++) {
      let localSum = 0, cnt = 0;
      for (let j = Math.max(0, f - winR); j <= Math.min(nFrames - 1, f + winR); j++) { localSum += flux[j]; cnt++; }
      const localMean = localSum / cnt;
      const thr = localMean * 1.8 + globalMax * 0.03;
      if (flux[f] > thr && flux[f] >= flux[f - 1] && flux[f] > flux[f + 1]) {
        const t = f * hop / sr;
        if (t - lastT >= minGap) {
          raw.push({ t: Math.round(t * 1000) / 1000, f0: peakFreq[f] });
          lastT = t;
        }
      }
    }
    if (!raw.length) return [];

    // 按整首歌的音高四分位映射到 4 条轨道（低音 -> 左，高音 -> 右），轨道分布更均匀
    const sorted = raw.map(b => b.f0).sort((a, b) => a - b);
    const q = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    const q1 = q(0.25), q2 = q(0.5), q3 = q(0.75);
    const degraded = !(q1 < q3);
    raw.forEach((b, i) => {
      if (degraded) b.track = i % 4;
      else b.track = b.f0 <= q1 ? 0 : (b.f0 <= q2 ? 1 : (b.f0 <= q3 ? 2 : 3));
      delete b.f0;
    });
    return raw;
  }

  // 解码整首音频并生成谱面
  async function analyze(url, opts) {
    opts = opts || {};
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error("浏览器不支持 AudioContext");
    if (typeof fetch !== "function") throw new Error("浏览器不支持 fetch");

    const resp = await fetch(url);
    if (!resp.ok) throw new Error("音频加载失败：" + resp.status);
    const arr = await resp.arrayBuffer();

    const ac = new AC();
    let buffer;
    try {
      buffer = await new Promise((resolve, reject) => {
        const ret = ac.decodeAudioData(arr, resolve, reject);
        if (ret && ret.then) ret.then(resolve, reject);
      });
    } finally {
      if (ac.close) { try { ac.close(); } catch (e) {} }
    }

    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const targetSr = opts.targetSampleRate || 22050;
    const mono = toMono(channels, buffer.sampleRate, targetSr);
    return analyzeSamples(mono.data, mono.sr, opts);
  }

  window.Melody = { analyze, analyzeSamples, toMono, fft };
})();