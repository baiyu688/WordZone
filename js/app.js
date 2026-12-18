// 主页面交互、曲目管理、错题本、导入 MP3
(function () {
  // 仅保留有音乐的曲目：使用目录下的《遗失的心跳》(ogg)
  const DEFAULT_SONGS = [
    { id: "lost-heartbeat", name: "🎵 遗失的心跳", duration: 243, audioUrl: "遗失的心跳.ogg", level: 1 },
    { id: "huayuji", name: "🎵 花雨纪", duration: 240, audioUrl: "花雨纪.mp3", level: 1 }
  ];

  const state = {
    mode: "single",
    bankKey: "cet4",
    song: DEFAULT_SONGS[0],
    speed: 4
  };

  // 读取内置音乐的真实时长，避免硬编码与文件实际不符
  DEFAULT_SONGS.forEach(song => {
    try {
      const probe = new Audio(song.audioUrl);
      probe.addEventListener("loadedmetadata", () => {
        if (isFinite(probe.duration) && probe.duration > 0) {
          song.duration = Math.round(probe.duration);
        }
      });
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

  // 单词本
  $("bank4Btn").onclick = () => { state.bankKey = "cet4"; $("bankTag").textContent = "四级"; };
  $("bank6Btn").onclick = () => { state.bankKey = "cet6"; $("bankTag").textContent = "六级"; };

  // 立即开始（使用首页所选模式，默认单人）
  $("startBtn").onclick = () => {
    state.bankKey = state.bankKey || "cet4";
    window.Game.start({ mode: state.mode || "single", bankKey: state.bankKey, song: state.song, speed: state.speed });
  };

  // 曲目页
  function renderSongs() {
    const list = $("songList");
    list.innerHTML = "";
    const custom = window.Storage.getSongs();
    const all = DEFAULT_SONGS.concat(custom);
    const progress = window.Storage.getProgress();
    all.forEach(song => {
      const div = document.createElement("div");
      div.className = "song-item";
      const passed = progress[song.id] && progress[song.id].passed;
      div.innerHTML = `
        <div class="info">
          <span class="name">${song.name} ${passed ? "✅" : ""}</span>
          <span class="meta">时长 ${song.duration}s · ${song.audioUrl ? "🎵 有音乐" : "无音乐"}</span>
        </div>
        <button class="btn blue" style="padding:6px 14px;font-size:13px">选择</button>`;
      div.querySelector("button").onclick = () => {
        state.song = song;
        show("homePage");
      };
      list.appendChild(div);
    });
  }
  $("songBtn").onclick = () => { renderSongs(); show("songPage"); };
  $("songBackBtn").onclick = () => show("homePage");
  $("speedRange").oninput = (e) => { state.speed = +e.target.value; $("speedVal").textContent = state.speed; };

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

  // 导入 MP3
  $("importBtn").onclick = () => $("fileInput").click();
  $("fileInput").onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const audio = new Audio(url);
    audio.onloadedmetadata = () => {
      const name = file.name.replace(/\.[^.]+$/, "");
      const song = window.Storage.addSong({ name: "🎵 " + name, duration: Math.round(audio.duration), audioUrl: url, level: 0 });
      alert("已导入：" + song.name + "（" + song.duration + "s）");
    };
    audio.onerror = () => alert("无法读取该音频文件");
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