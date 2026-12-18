// 本地存储：错题本、关卡进度、设置
(function () {
  const KEY_WRONG = "mpb_wrong";
  const KEY_PROGRESS = "mpb_progress";
  const KEY_SONGS = "mpb_songs";

  function load(k, def) {
    try { return JSON.parse(localStorage.getItem(k)) || def; }
    catch (e) { return def; }
  }
  function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

  const Storage = {
    getWrong() { return load(KEY_WRONG, {}); },          // { word: {pos, meaning, count} }
    addWrong(item) {
      const w = this.getWrong();
      if (w[item.word]) w[item.word].count++;
      else w[item.word] = { pos: item.pos, meaning: item.meaning, count: 1 };
      save(KEY_WRONG, w);
    },
    removeWrong(word) {
      const w = this.getWrong();
      delete w[word];
      save(KEY_WRONG, w);
    },
    clearWrong() { save(KEY_WRONG, {}); },

    getProgress() { return load(KEY_PROGRESS, {}); },     // { songId: {passed:true, bestScore} }
    setProgress(songId, data) {
      const p = this.getProgress();
      p[songId] = Object.assign({}, p[songId], data);
      save(KEY_PROGRESS, p);
    },

    getSongs() { return load(KEY_SONGS, []); },
    addSong(song) {
      const s = this.getSongs();
      song.id = song.id || ("song_" + Date.now());
      s.push(song);
      save(KEY_SONGS, s);
      return song;
    },
    removeSong(id) {
      const s = this.getSongs().filter(x => x.id !== id);
      save(KEY_SONGS, s);
    }
  };
  window.Storage = Storage;
})();