(function () {
  "use strict";
  if (new URLSearchParams(location.search).get("embed") === "1") return;

  const manifestUrl = "/assets/audio/christmas-2026/tracks.json";
  const storageKey = "bologna-christmas-bgm:v1";
  const channelName = "bologna-christmas-bgm:v1";
  const expiry = 7000;
  const id = window.crypto && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  // The native UNIBO SWITCH sound can be enabled before tracks.json resolves
  // and this controller exists. Keep the user's intent ("wanted") separate
  // from whether sound is actually audible, so an offscreen native page does
  // not leave the whole-site BGM suspended.
  let switchNativeWanted = window.__uniboSwitchNativeAudioEnabled === true;
  let switchNativeAudible = typeof window.__uniboSwitchNativeAudioAudible === "boolean"
    ? window.__uniboSwitchNativeAudioAudible
    : switchNativeWanted;
  let bgmController = null;
  window.addEventListener("message", function (event) {
    if (event.origin !== location.origin || !event.data || event.data.type !== "unibo-switch-audio") return;
    try {
      const frame = event.source && event.source.frameElement;
      if (!frame || !new URL(frame.src, location.href).pathname.endsWith("/creative-lab/unibo-switch.html")) return;
    } catch (_) { return; }
    switchNativeWanted = event.data.enabled === true;
    switchNativeAudible = typeof event.data.audible === "boolean" ? event.data.audible : switchNativeWanted;
    if (bgmController) bgmController.setNativeAudio(switchNativeAudible);
  });
  let store = null;
  let storageAvailable = false;
  try {
    store = sessionStorage;
    const probe = storageKey + ":probe";
    store.setItem(probe, "1");
    store.removeItem(probe);
    storageAvailable = true;
  } catch (_) { store = null; }

  // sessionStorage may be cloned into a new same-origin tab opened by another tab.
  try {
    if (window.opener && window.opener !== window) {
      let sameOrigin = false;
      try { sameOrigin = window.opener.location.origin === location.origin; } catch (_) {}
      if (sameOrigin) {
        if (store) store.removeItem(storageKey);
        try { window.opener = null; } catch (_) {}
      }
    }
  } catch (_) {}

  fetch(manifestUrl, { cache: "force-cache" })
    .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
    .then(function (manifest) {
      if (manifest.enabled && Array.isArray(manifest.tracks) && manifest.tracks.length) mount(manifest.tracks);
    })
    .catch(function () {});

  function mount(items) {
    const tracks = items.filter(function (t) {
      return t && typeof t.id === "string" && typeof t.title === "string" &&
        typeof t.src === "string" && t.src.indexOf("/assets/audio/christmas-2026/") === 0;
    });
    if (!tracks.length) return;

    // The manifest request may have resolved after the user toggled native
    // sound. Re-read both flags when the controller is finally mounted.
    switchNativeWanted = window.__uniboSwitchNativeAudioEnabled === true || switchNativeWanted;
    if (typeof window.__uniboSwitchNativeAudioAudible === "boolean") switchNativeAudible = window.__uniboSwitchNativeAudioAudible;
    else if (typeof window.__uniboSwitchNativeAudioEnabled === "boolean") switchNativeAudible = switchNativeWanted;

    function randomState() {
      return { version: 1, trackId: tracks[Math.floor(Math.random() * tracks.length)].id, currentTime: 0, volume: .25, muted: false, playing: false };
    }
    let state = randomState();
    if (store) {
      try {
        const saved = JSON.parse(store.getItem(storageKey) || "null");
        if (saved && saved.version === 1 && tracks.some(function (t) { return t.id === saved.trackId; })) {
          state = {
            version: 1,
            trackId: saved.trackId,
            currentTime: Number.isFinite(saved.currentTime) && saved.currentTime > 0 ? saved.currentTime : 0,
            volume: Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : .25,
            muted: saved.muted === true,
            playing: saved.playing === true && saved.userEnabled === true
          };
        }
      } catch (_) { storageAvailable = false; }
    }
    const track = tracks.find(function (t) { return t.id === state.trackId; }) || tracks[0];
    let restoreTime = state.currentTime;
    let wantsPlay = state.playing;
    let autoplayBlocked = false;
    let playbackError = false;
    let pageActive = true;
    let expanded = false;
    let ownStartedAt = 0;
    let peerBlocked = false;
    const peers = new Map();
    const film = document.querySelector("#ce-posto video");
    const localSuspensions = new Set(switchNativeAudible ? ["switch-native"] : []);
    if (film && !film.paused && !film.ended) localSuspensions.add("campus-film");
    const remoteSuspensions = new Map();
    let channel = null;
    let heartbeat = 0;
    let saveTimer = 0;
    let restoreTimer = 0;
    let tabVisible = document.visibilityState !== "hidden";

    const shell = document.createElement("aside");
    shell.className = "christmas-bgm";
    shell.setAttribute("aria-label", "圣诞背景音乐");
    shell.innerHTML =
      '<button class="christmas-bgm__capsule" type="button" aria-label="圣诞音乐控制" aria-expanded="false" aria-controls="christmas-bgm-panel">' +
        '<span class="christmas-bgm__note" aria-hidden="true">♫</span><span class="christmas-bgm__capsule-label">圣诞音乐</span><span class="christmas-bgm__status" data-status></span>' +
      '</button><section class="christmas-bgm__panel" id="christmas-bgm-panel" hidden>' +
        '<div class="christmas-bgm__heading"><div><p class="christmas-bgm__eyebrow">BOLOGNA STUDENTS · CHRISTMAS</p><h2 data-title></h2><p class="christmas-bgm__artist" data-artist></p></div><button class="christmas-bgm__close" type="button" aria-label="收起音乐面板">×</button></div>' +
        '<p class="christmas-bgm__message" data-message role="status" aria-live="polite"></p>' +
        '<label class="christmas-bgm__range-label" for="christmas-bgm-seek"><span>播放进度</span><span data-time>0:00 / 0:00</span></label>' +
        '<input id="christmas-bgm-seek" class="christmas-bgm__range" data-seek type="range" min="0" max="1000" value="0" aria-label="播放进度">' +
        '<div class="christmas-bgm__controls"><button class="christmas-bgm__play" data-play type="button"></button><button class="christmas-bgm__mute" data-mute type="button"></button><label class="christmas-bgm__volume-label" for="christmas-bgm-volume">音量</label><input id="christmas-bgm-volume" class="christmas-bgm__range christmas-bgm__volume" data-volume type="range" min="0" max="1" step="0.01" aria-label="音量"></div>' +
        '<p class="christmas-bgm__footnote">默认静音，点击播放后才开启；影片播放时暂停背景音乐。部分手机请用设备音量调节。</p></section>';
    document.body.appendChild(shell);
    const q = function (sel) { return shell.querySelector(sel); };
    const consentNotice = document.getElementById("umami-consent-notice");
    if (consentNotice) {
      const adjustForConsentNotice = function () {
        const rect = consentNotice.getBoundingClientRect();
        const style = window.getComputedStyle(consentNotice);
        const visibleAtBottom = !consentNotice.hidden && style.display !== "none" &&
          style.visibility !== "hidden" && rect.height > 0 && rect.top < window.innerHeight;
        shell.style.setProperty("--bgm-consent-offset", visibleAtBottom ? Math.ceil(window.innerHeight - rect.top + 12) + "px" : "0px");
      };
      adjustForConsentNotice();
      if ("ResizeObserver" in window) new ResizeObserver(adjustForConsentNotice).observe(consentNotice);
      if ("MutationObserver" in window) new MutationObserver(adjustForConsentNotice).observe(consentNotice, { attributes: true, attributeFilter: ["class", "style", "hidden"] });
      window.addEventListener("resize", adjustForConsentNotice);
    }
    const capsule = q(".christmas-bgm__capsule");
    const panel = q(".christmas-bgm__panel");
    const status = q("[data-status]");
    const message = q("[data-message]");
    const title = q("[data-title]");
    const artist = q("[data-artist]");
    const playButton = q("[data-play]");
    const muteButton = q("[data-mute]");
    const seek = q("[data-seek]");
    const volume = q("[data-volume]");
    const timeLabel = q("[data-time]");

    const audio = document.createElement("audio");
    audio.preload = "none";
    audio.loop = true;
    audio.playsInline = true;
    audio.setAttribute("aria-hidden", "true");
    audio.src = track.src;
    audio.volume = state.volume;
    audio.muted = state.muted;
    document.body.appendChild(audio);
    title.textContent = track.title;
    artist.textContent = track.artist || "";
    artist.hidden = !track.artist;
    volume.value = String(state.volume);

    if ("BroadcastChannel" in window) {
      try {
        channel = new BroadcastChannel(channelName);
        channel.addEventListener("message", onMessage);
      } catch (_) { channel = null; }
    }

    function save() {
      state.currentTime = restoreTime || Math.max(0, audio.currentTime || 0);
      state.volume = Number.isFinite(audio.volume) ? audio.volume : state.volume;
      state.muted = audio.muted;
      state.playing = wantsPlay;
      state.userEnabled = wantsPlay;
      if (store) {
        try { store.setItem(storageKey, JSON.stringify(state)); }
        catch (_) { storageAvailable = false; }
      }
      render();
    }
    function timeText(value) {
      if (!Number.isFinite(value) || value < 0) value = 0;
      return Math.floor(value / 60) + ":" + String(Math.floor(value % 60)).padStart(2, "0");
    }
    function render() {
      const playing = !audio.paused && !audio.ended;
      capsule.setAttribute("aria-expanded", String(expanded));
      panel.hidden = !expanded;
      playButton.textContent = playing ? "暂停" : (autoplayBlocked ? "点击开启音乐" : "播放");
      playButton.setAttribute("aria-label", playing ? "暂停背景音乐" : "播放背景音乐");
      muteButton.textContent = audio.muted ? "取消静音" : "静音";
      muteButton.setAttribute("aria-pressed", String(audio.muted));
      volume.value = String(audio.volume);
      status.textContent = playbackError ? "音频不可用" : peerBlocked ? "其他标签页正在播放" : (playing ? "正在播放" : (autoplayBlocked && wantsPlay ? "点击开启" : (wantsPlay ? "准备播放" : "已暂停")));
      message.textContent = playbackError ? "音频加载或播放失败，可点击播放重试。" : peerBlocked ? "背景音乐正在此网站的另一个标签页播放。" :
        (autoplayBlocked && wantsPlay ? "浏览器需要你点击“播放”后才能开启音乐。" :
          (!storageAvailable ? "浏览器未开放会话存储；音乐状态无法跨页面保存。" : ""));
      const metadataReady = audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0;
      const duration = metadataReady ? audio.duration : 0;
      // Before metadata arrives audio.currentTime can be 0 even though a saved
      // restore position exists. Show that saved position, not a false 0:00.
      const current = !metadataReady && restoreTime > 0 ? restoreTime : (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
      if (metadataReady && document.activeElement !== seek) seek.value = String(Math.round(current / duration * 1000));
      timeLabel.textContent = timeText(current) + " / " + (metadataReady ? timeText(duration) : "--:--");
    }
    function send(type, reason, playing) {
      if (!channel) return;
      // An explicit takeover announces the claim before the play() promise
      // settles, so report the intended audible state instead of the still
      // paused element. Peers use `playing` to decide who owns playback.
      const audible = typeof playing === "boolean" ? playing : !audio.paused;
      try { channel.postMessage({ type: type, id: id, startedAt: ownStartedAt, playing: audible, reason: reason || "", at: Date.now() }); } catch (_) {}
    }
    function newer(peer) { return peer.startedAt > ownStartedAt || (peer.startedAt === ownStartedAt && peer.id > id); }
    function blocked() { return localSuspensions.size > 0 || remoteSuspensions.size > 0; }
    function clearRemote(reason) {
      if (!reason) return;
      Array.from(remoteSuspensions.keys()).forEach(function (key) {
        if (key === reason || key.indexOf(reason + ":") === 0) remoteSuspensions.delete(key);
      });
    }
    function heartbeatStart() {
      if (!channel || heartbeat) return;
      heartbeat = setInterval(function () {
        if (!audio.paused) send("heartbeat");
        syncPeers();
        // Broadcast each reason separately: a combined "a,b" key cannot be
        // cleared by a later "resume(a)" and would linger until expiry.
        if (localSuspensions.size) localSuspensions.forEach(function (reason) { send("suspend-heartbeat", id + ":" + reason); });
        else if (audio.paused) { clearInterval(heartbeat); heartbeat = 0; }
      }, 2200);
    }
    // A restored or freshly opened background tab may not have received any
    // peer broadcast yet. Ask who is actually playing before auto-resuming.
    function restoreWithPeerProbe() {
      if (restoreTimer || !pageActive || !tabVisible || !wantsPlay || !audio.paused) return;
      if (autoplayBlocked || playbackError || blocked()) { render(); return; }
      send("probe");
      restoreTimer = window.setTimeout(function () {
        restoreTimer = 0;
        if (!pageActive || !tabVisible || !wantsPlay || !audio.paused || blocked()) { render(); return; }
        if (Array.from(peers.values()).some(function (p) { return p.playing; })) { peerBlocked = true; render(); return; }
        start(false);
      }, 260);
    }
    function syncPeers() {
      const now = Date.now();
      remoteSuspensions.forEach(function (at, key) { if (now - at > expiry) remoteSuspensions.delete(key); });
      peers.forEach(function (p, key) { if (now - p.at > expiry) peers.delete(key); });
      // A claim compare alone is not the playback right: a peer that is
      // actually playing owns the airwaves even if its claim is older than
      // this tab's last (possibly rejected) claim timestamp.
      peerBlocked = Array.from(peers.values()).some(function (peer) {
        return (audio.paused && peer.playing) || newer(peer);
      });
      if (!peerBlocked && !blocked() && wantsPlay && audio.paused && !autoplayBlocked && !playbackError &&
          !restoreTimer && pageActive && tabVisible) start(false);
      render();
    }
    function onMessage(event) {
      const data = event.data;
      if (!data || data.id === id || typeof data.id !== "string") return;
      if (data.type === "release") {
        peers.delete(data.id);
        Array.from(remoteSuspensions.keys()).forEach(function (key) { if (key.indexOf(data.id + ":") === 0) remoteSuspensions.delete(key); });
      } else if (data.type === "suspend" || data.type === "suspend-heartbeat") {
        remoteSuspensions.set(data.reason || data.id, Date.now());
        if (!audio.paused) { send("release"); audio.pause(); save(); }
      } else if (data.type === "resume") {
        clearRemote(data.reason || "");
      } else if (data.type === "probe") {
        if (!audio.paused) send("claim");
      } else if (data.type === "claim" || data.type === "heartbeat") {
        peers.set(data.id, { id: data.id, startedAt: Number(data.startedAt) || 0, at: Date.now(), playing: data.playing === true });
        if (!audio.paused && newer(peers.get(data.id))) { audio.pause(); clearInterval(heartbeat); heartbeat = 0; }
        else if (!audio.paused) send("claim");
      } else return;
      syncPeers();
    }
    function claim(force) {
      const now = Date.now();
      peers.forEach(function (p, key) { if (now - p.at > expiry) peers.delete(key); });
      // Compare against the candidate timestamp, and only publish it when the
      // claim succeeds. A rejected claim must not make this tab look newer
      // than the tab that is actually playing.
      if (Array.from(peers.values()).some(function (p) {
        return (!force && p.playing) || p.startedAt > now || (p.startedAt === now && p.id > id);
      })) { peerBlocked = true; render(); return false; }
      ownStartedAt = now;
      peerBlocked = false;
      return true;
    }
    function playbackFailed(error) {
      autoplayBlocked = error && error.name === "NotAllowedError";
      playbackError = !autoplayBlocked && (!error || error.name !== "AbortError");
      // Drop our stale claim so other tabs can resume instead of staying silent.
      ownStartedAt = 0;
      send("release");
      localSuspensions.forEach(function (reason) { send("suspend", id + ":" + reason); });
      save();
    }
    function start(fromGesture) {
      if (!pageActive || !tabVisible || (!fromGesture && (!wantsPlay || autoplayBlocked || playbackError))) return;
      if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; }
      if (fromGesture) {
        autoplayBlocked = false;
        if (playbackError && audio.error) audio.load();
        playbackError = false;
      }
      wantsPlay = true;
      save();
      if (blocked()) { render(); return; }
      if (!claim(fromGesture === true)) return;
      // Only an explicit gesture announces the takeover before playback; an
      // automatic restore waits for a successful play so a failure cannot
      // interrupt a healthy tab.
      let result;
      try { result = audio.play(); }
      catch (error) { playbackFailed(error); return; }
      if (fromGesture) send("claim", "", true);
      const confirmed = function () {
        if (!wantsPlay || blocked() || !pageActive || !tabVisible) { audio.pause(); save(); return; }
        ownStartedAt = Date.now();
        if (!fromGesture) send("claim");
        autoplayBlocked = false;
        heartbeatStart();
        save();
      };
      if (result && typeof result.then === "function") result.then(confirmed).catch(playbackFailed);
      else confirmed();
      if (fromGesture) expanded = true;
      render();
    }
    function pauseByUser() {
      wantsPlay = false;
      if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; }
      audio.pause();
      clearInterval(heartbeat);
      heartbeat = 0;
      send("release");
      save();
    }
    function suspend(reason) {
      // A blanket release clears every "id:reason" key in other tabs, so only
      // relinquish the playback claim when taking the first hold; then
      // re-broadcast all active reasons to keep multiple holds consistent.
      const firstHold = localSuspensions.size === 0;
      localSuspensions.add(reason);
      if (firstHold) send("release");
      localSuspensions.forEach(function (active) { send("suspend", id + ":" + active); });
      audio.pause();
      save();
      heartbeatStart();
      render();
    }
    // silent = yield the lock without trying to start playback (pagehide).
    function resume(reason, silent) {
      const token = id + ":" + reason;
      localSuspensions.delete(reason);
      clearRemote(token);
      send("resume", token);
      if (!silent && !blocked() && wantsPlay && pageActive && tabVisible) restoreWithPeerProbe();
      else render();
    }

    capsule.addEventListener("click", function () {
      if (audio.paused && wantsPlay) {
        start(true);
        expanded = true;
      } else expanded = !expanded;
      render();
    });
    q(".christmas-bgm__close").addEventListener("click", function () { expanded = false; render(); });
    playButton.addEventListener("click", function () { if (audio.paused) start(true); else pauseByUser(); render(); });
    muteButton.addEventListener("click", function () { audio.muted = !audio.muted; save(); });
    seek.addEventListener("input", function () {
      if (Number.isFinite(audio.duration) && audio.duration > 0) { audio.currentTime = Number(seek.value) / 1000 * audio.duration; restoreTime = 0; save(); }
    });
    volume.addEventListener("input", function () { audio.volume = Math.max(0, Math.min(1, Number(volume.value))); save(); });
    audio.addEventListener("loadedmetadata", function () {
      if (restoreTime > 0 && Number.isFinite(audio.duration) && audio.duration > 0) {
        try {
          audio.currentTime = Math.min(restoreTime, Math.max(0, audio.duration - .25));
          restoreTime = 0;
        } catch (_) {}
      }
      render();
    });
    audio.addEventListener("timeupdate", function () {
      render();
      if (!saveTimer) saveTimer = window.setTimeout(function () { saveTimer = 0; save(); }, 1800);
    });
    audio.addEventListener("durationchange", render);
    audio.addEventListener("volumechange", save);
    audio.addEventListener("play", function () { heartbeatStart(); render(); });
    audio.addEventListener("pause", render);
    audio.addEventListener("error", function () { playbackFailed(audio.error); });
    audio.addEventListener("ended", function () { try { audio.currentTime = 0; } catch (_) {} save(); if (wantsPlay) start(false); });

    if (film) {
      film.addEventListener("play", function () { if (!localSuspensions.has("campus-film")) suspend("campus-film"); });
      const releaseFilm = function () { if (localSuspensions.has("campus-film")) resume("campus-film"); };
      ["pause", "ended", "emptied", "error"].forEach(function (event) { film.addEventListener(event, releaseFilm); });
    }
    bgmController = window.BolognaChristmasBgm = {
      suspend: suspend,
      resume: resume,
      pause: pauseByUser,
      setNativeAudio: function (audible) {
        if (audible) suspend("switch-native");
        else resume("switch-native");
      },
      getState: function () {
        return {
          trackId: track.id, currentTime: audio.currentTime || 0, volume: audio.volume,
          muted: audio.muted, playing: !audio.paused, wantsPlay: wantsPlay,
          suspensions: Array.from(localSuspensions), remoteSuspensions: Array.from(remoteSuspensions.keys()),
          pendingRestore: restoreTime, tabVisible: tabVisible, peerBlocked: peerBlocked
        };
      }
    };
    if (localSuspensions.size) {
      localSuspensions.forEach(function (reason) { send("suspend", id + ":" + reason); });
      heartbeatStart();
    }
    let peerSweep = channel ? window.setInterval(syncPeers, 2500) : 0;
    document.addEventListener("visibilitychange", function () {
      tabVisible = document.visibilityState !== "hidden";
      if (!tabVisible) {
        if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; }
        if (!audio.paused) { audio.pause(); save(); }
        clearInterval(heartbeat);
        heartbeat = 0;
        send("release");
        if (localSuspensions.size) {
          localSuspensions.forEach(function (reason) { send("suspend", id + ":" + reason); });
          heartbeatStart();
        }
        render();
      } else if (wantsPlay) restoreWithPeerProbe();
    });
    window.addEventListener("pagehide", function () {
      pageActive = false;
      save();
      clearInterval(heartbeat);
      if (peerSweep) clearInterval(peerSweep);
      if (saveTimer) clearTimeout(saveTimer);
      if (restoreTimer) { clearTimeout(restoreTimer); restoreTimer = 0; }
      peerSweep = 0;
      saveTimer = 0;
      heartbeat = 0;
      send("release");
      localSuspensions.forEach(function (reason) { send("resume", id + ":" + reason); });
      audio.pause();
    });
    window.addEventListener("pageshow", function (event) {
      if (!event.persisted) return;
      pageActive = true;
      tabVisible = document.visibilityState !== "hidden";
      ownStartedAt = 0;
      peerBlocked = false;
      peers.clear();
      remoteSuspensions.clear();
      // The native page may have changed while this page was in BFCache.
      switchNativeAudible = typeof window.__uniboSwitchNativeAudioAudible === "boolean"
        ? window.__uniboSwitchNativeAudioAudible
        : (window.__uniboSwitchNativeAudioEnabled === true);
      if (switchNativeAudible) localSuspensions.add("switch-native");
      else localSuspensions.delete("switch-native");
      if (film && !film.paused && !film.ended) localSuspensions.add("campus-film");
      else localSuspensions.delete("campus-film");
      if (channel && !peerSweep) peerSweep = window.setInterval(syncPeers, 2500);
      localSuspensions.forEach(function (reason) { send("suspend", id + ":" + reason); });
      if (localSuspensions.size) heartbeatStart();
      render();
      if (wantsPlay) restoreWithPeerProbe();
    });
    if (wantsPlay) restoreWithPeerProbe();
    render();
  }
})();
