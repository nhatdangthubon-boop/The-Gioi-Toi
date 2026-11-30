// Thế giới & Tôi — Audio Engine (MP3 BGM Crossfade + Web Audio Ambient Fallback + Scroll SFX)
window.StoryAudio = (() => {
  let ctx = null;
  let bgmEnabled = false;
  let sfxEnabled = true;
  let volume = 0.45;
  let currentAudio = null;
  let currentSrc = null;
  let ambientNodes = null;
  let currentMood = 'calm';
  let fadeInterval = null;

  function ensureCtx() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function stopAmbient() {
    if (ambientNodes) {
      try {
        ambientNodes.gain.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + 0.4);
        setTimeout(() => {
          try { ambientNodes.osc1.stop(); ambientNodes.osc2.stop(); } catch (e) {}
          ambientNodes = null;
        }, 450);
      } catch (e) { ambientNodes = null; }
    }
  }

  function startAmbient(mood) {
    stopAmbient();
    if (!bgmEnabled) return;
    const c = ensureCtx();
    if (!c) return;
    const freqMap = {
      calm: [110, 164.8],
      mystery: [82.4, 123.5],
      horror: [55, 58.3],
      underground: [65.4, 98.0]
    };
    const [f1, f2] = freqMap[mood] || freqMap.mystery;
    const osc1 = c.createOscillator();
    const osc2 = c.createOscillator();
    const filter = c.createBiquadFilter();
    const gain = c.createGain();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.value = f1;
    osc2.frequency.value = f2;
    filter.type = 'lowpass';
    filter.frequency.value = mood === 'horror' ? 220 : 320;
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.linearRampToValueAtTime(volume * 0.14, c.currentTime + 1.2);
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    osc1.start();
    osc2.start();
    ambientNodes = { osc1, osc2, gain };
    updateStatus('Ambient (' + mood + ')');
  }

  function fadeOutAndStop(audioEl) {
    if (!audioEl) return;
    const startVol = audioEl.volume;
    let step = 0;
    const iv = setInterval(() => {
      step++;
      audioEl.volume = Math.max(0, startVol * (1 - step / 12));
      if (step >= 12) {
        clearInterval(iv);
        audioEl.pause();
        audioEl.src = '';
      }
    }, 50);
  }

  function playTrack(src, mood) {
    currentMood = mood || 'mystery';
    if (!bgmEnabled) return;
    if (currentSrc === src && currentAudio && !currentAudio.paused) return;

    if (currentAudio) fadeOutAndStop(currentAudio);
    stopAmbient();
    currentSrc = src;

    if (!src) {
      startAmbient(currentMood);
      return;
    }

    const audio = new Audio(src);
    audio.loop = true;
    audio.volume = 0;
    audio.addEventListener('canplaythrough', () => {
      if (!bgmEnabled || currentSrc !== src) return;
      audio.play().then(() => {
        currentAudio = audio;
        let step = 0;
        clearInterval(fadeInterval);
        fadeInterval = setInterval(() => {
          step++;
          audio.volume = Math.min(volume, volume * (step / 15));
          if (step >= 15) clearInterval(fadeInterval);
        }, 60);
        updateStatus(src.split('/').pop());
      }).catch(() => startAmbient(currentMood));
    }, { once: true });

    audio.addEventListener('error', () => {
      // MP3 not uploaded yet -> seamless procedural ambient fallback
      if (bgmEnabled && currentSrc === src) startAmbient(currentMood);
    }, { once: true });
    audio.load();
  }

  function toggleBgm(src, mood) {
    bgmEnabled = !bgmEnabled;
    if (bgmEnabled) {
      ensureCtx();
      playTrack(src, mood);
    } else {
      if (currentAudio) { fadeOutAndStop(currentAudio); currentAudio = null; }
      stopAmbient();
      currentSrc = null;
      updateStatus('');
    }
    return bgmEnabled;
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, parseFloat(v)));
    if (currentAudio) currentAudio.volume = volume;
    if (ambientNodes && ctx) {
      ambientNodes.gain.gain.setTargetAtTime(volume * 0.14, ctx.currentTime, 0.1);
    }
  }

  function toggleSfx() {
    sfxEnabled = !sfxEnabled;
    if (sfxEnabled) ensureCtx();
    return sfxEnabled;
  }

  function playSfx(type) {
    if (!sfxEnabled) return;
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const osc = c.createOscillator();
    const g = c.createGain();
    if (type === 'alarm') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.linearRampToValueAtTime(760, now + 0.18);
      osc.frequency.linearRampToValueAtTime(520, now + 0.36);
      g.gain.setValueAtTime(volume * 0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    } else if (type === 'flash') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1200, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.35);
      g.gain.setValueAtTime(volume * 0.22, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    } else if (type === 'dread') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(62, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.7);
      g.gain.setValueAtTime(volume * 0.25, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(150, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.22);
      g.gain.setValueAtTime(volume * 0.25, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    }
    osc.connect(g);
    g.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.8);
  }

  function updateStatus(text) {
    const el = document.getElementById('track-status');
    if (el) el.textContent = text ? ('♪ ' + text) : '';
  }

  return { playTrack, toggleBgm, setVolume, toggleSfx, playSfx, isBgmOn: () => bgmEnabled };
})();
