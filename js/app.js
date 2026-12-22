// 主页面交互、曲目管理、错题本、导入 MP3
(function () {
  // 仅保留有音乐的曲目：使用目录下的《遗失的心跳》(mp3)
  const DEFAULT_SONGS = [
    { id: "lost-heartbeat", name: "🎵 遗失的心跳", duration: 243, audioUrl: "遗失的心跳.mp3", level: 1 },
    { id: "huayuji", name: "🎵 花雨纪", duration: 240, audioUrl: "花雨纪.mp3", level: 1 },
    { id: "storie-brevi", name: "🎵 STORIE BREVI", duration: 210, audioUrl: "STORIE%20BREVI.mp3", level: 1 },
    { id: "wait-for-me", name: "🎵 Wait For Me", duration: 240, audioUrl: "wait%20for%20me.mp3", level: 1 }
  ];

  // 全局唯一音频元素（和首页播放器一个思路）：页面打开就建好，点「开始游戏」时只 play()
  const player = new Audio();
  player.preload = "metadata";
  player.setAttribute("playsinline", "");
  window.AppAudio = { el: player };

  // 本次会话的候选曲目：内置 4 首 + 导入的本地文件（刷新即失效，和首页播放器一致）
  const songs = DEFAULT_SONGS.slice();

  // 判断当前设备/浏览器能否播放该音频（iOS Safari 不支持 Ogg Vorbis）
  function mimeOf(url) {
    const u = (url || "").toLowerCase();
    if (u.endsWith(".ogg") || u.endsWith(".oga")) return "audio/ogg";
    if (u.endsWith(".mp3")) return "audio/mpeg";
    if (u.endsWith(".m4a") || u.endsWith(".aac")) return "audio/mp4";
    if (u.endsWith(".wav")) return "audio/wav";
    return "audio/mpeg";
  }
  function canPlaySong(url) {
    try {
      const a = document.createElement("audio");
      return !!a.canPlayType && a.canPlayType(mimeOf(decodeURIComponent(url))) !== "";
    } catch (e) { return true; }
  }

  const state = {
    mode: "single",
    bankKey: "cet4",
    // 默认选第一首「当前设备能播放」的曲目，避免手机(iOS)默认落到不支持的 .ogg 上导致没歌
    song: songs.find(s => s.audioUrl && canPlaySong(s.audioUrl)) || songs[0],
    speed: 4
  };

  // 默认曲目先挂到播放器上（只读元数据）：点「开始」时直接 play() 即可
  if (state.song && state.song.audioUrl) {
    try { player.src = state.song.audioUrl; } catch (e) {}
  }

  // 读取真实时长（只拉文件头，不下载音乐本体）
  songs.forEach(song => {
    if (!song.audioUrl) return;
    try {
      const probe = new Audio();
      probe.preload = "metadata";
      probe.addEventListener("loadedmetadata", () => {
        if (isFinite(probe.duration) && probe.duration > 0) {
          song.duration = Math.round(probe.duration);
        }
      });
      probe.src = song.audioUrl;
      probe.load();
    } catch (e) {}
  });

  const $ = (id) => document.getElementById(id);

  function show(pageId) {
    ["homePage", "songPage", "wrongPage", "resultPage"].forEach(id => $(id).classList.add("hidden"));
    $(pageId).classList.remove("hidden");
  }

  // 模式选择
  document.querySelectorAll(".menu-item").forEach(el => {
    el.addEventListener("click", () => {
      state.mode = el.dataset.mode;
      document.querySelectorAll(".menu-item").forEach(x => x.style.outline = "");
      el.style.outline = "3px solid #b35a72";
    });
  });

  // 难度（自由连续调节）：同一个数值同时决定随机出块的「方块数量」与「下落速度」
  const DIFF_LEVELS = [
    { max: 2, name: "简单" },
    { max: 4, name: "普通" },
    { max: 6, name: "中等" },
    { max: 8, name: "困难" },
    { max: 10, name: "极难" }
  ];
  function diffLabel(v) {
    const lv = DIFF_LEVELS.find(x => v <= x.max) || DIFF_LEVELS[DIFF_LEVELS.length - 1];
    return lv.name + " · " + v;
  }
  function applyDifficulty(v) {
    v = +v;
    state.speed = v;
    $("diffTag").textContent = diffLabel(v);
  }
  $("difficultyRange").oninput = (e) => applyDifficulty(e.target.value);
  applyDifficulty(state.speed);

  // 立即开始（使用首页所选模式，默认单人）
  $("startBtn").onclick = () => {
    state.bankKey = state.bankKey || "cet4";
    window.Game.start({ mode: state.mode || "single", bankKey: state.bankKey, song: state.song, speed: state.speed });
  };

  // 曲目页：候选 = 内置曲目 + 本次会话导入的歌（和首页播放器的候选逻辑一致）
  function renderSongs() {
    const list = $("songList");
    list.innerHTML = "";
    const progress = window.Storage.getProgress();
    songs.forEach(song => {
      const div = document.createElement("div");
      div.className = "song-item";
      const passed = progress[song.id] && progress[song.id].passed;
      const selected = state.song && state.song.id === song.id;
      if (selected) div.classList.add("selected");
      div.innerHTML = `
        <div class="info">
          <span class="name">${song.name} ${passed ? "✅" : ""}${selected ? '<span class="cur-badge">✓ 当前</span>' : ""}</span>
          <span class="meta">时长 ${song.duration ? song.duration + "s" : "读取中"} · ${song.audioUrl ? (canPlaySong(song.audioUrl) ? "🎵 有音乐" : "⚠️ 当前设备不支持此格式") : "无音乐"}</span>
        </div>
        <button class="btn ${selected ? "ghost" : "blue"}" style="padding:6px 14px;font-size:13px">${selected ? "✓ 已选" : "选择"}</button>`;
      div.querySelector("button").onclick = () => {
        if (song.audioUrl && !canPlaySong(song.audioUrl)) {
          alert("当前设备/浏览器无法播放该音频格式（如 iOS 不支持 .ogg），请换用其它曲目。");
        }
        state.song = song;
        // 选定即把该曲挂到全局播放器上（只读元数据，不出声），点「开始游戏」时直接 play()
        if (song.audioUrl) {
          try { player.src = song.audioUrl; } catch (e) {}
        }
        show("homePage");
      };
      list.appendChild(div);
    });
  }
  $("songBtn").onclick = () => { renderSongs(); show("songPage"); };
  $("songBackBtn").onclick = () => show("homePage");


  // 错题本
  function renderWrong() {
    const list = $("wrongList");
    const wrong = window.Storage.getWrong();
    const keys = Object.keys(wrong);
    if (!keys.length) { list.innerHTML = '<p class="muted" style="text-align:center;padding:20px">暂无错题，继续努力～</p>'; return; }
    list.innerHTML = "";
    keys.forEach(k => {
      const it = wrong[k];
      const row = document.createElement("div");
      row.className = "word-row";
      row.innerHTML = `
        <div><span class="w">${k}</span> <span class="m">${it.pos} ${it.meaning}</span></div>
        <div><span class="c">错 ${it.count}</span> <button class="btn ghost" style="padding:2px 8px;font-size:12px;margin-left:6px">移除</button></div>`;
      row.querySelector("button").onclick = () => { window.Storage.removeWrong(k); renderWrong(); };
      list.appendChild(row);
    });
  }
  $("wrongBtn").onclick = () => { renderWrong(); show("wrongPage"); };
  $("wrongBackBtn").onclick = () => show("homePage");
  $("wrongClearBtn").onclick = () => { if (confirm("确认清空错题本？")) { window.Storage.clearWrong(); renderWrong(); } };

  // 导入 MP3：只加入本次会话的候选列表（和首页播放器一样，刷新后失效）
  $("importBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    const probe = new Audio(url);
    probe.onloadedmetadata = () => {
      const name = file.name.replace(/\.[^.]+$/, "");
      const song = {
        id: "song_" + Date.now(),
        name: "🎵 " + name,
        duration: isFinite(probe.duration) ? Math.round(probe.duration) : 90,
        audioUrl: url,
        level: 0
      };
      songs.push(song);
      state.song = song;
      try { player.src = url; } catch (err) {}
      alert("已导入：" + song.name + "（" + song.duration + "s），已设为当前曲目");
    };
    probe.onerror = () => alert("无法读取该音频文件");
  };

  // 游戏内退出/重试/返回
  $("quitBtn").onclick = () => { if (confirm("退出本局？")) window.Game.quit(); };
  $("retryBtn").onclick = () => {
    const s = window.Game.state;
    const cfg = s.config;
    window.Game.quit();
    window.Game.start(cfg);
  };
  $("homeBtn").onclick = () => { window.Game.quit(); show("homePage"); };

  // 暴露给 Game 用
  window.AppState = state;
})();