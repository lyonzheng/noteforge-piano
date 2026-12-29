(() => {
  "use strict";

  // smplr plays the public-domain Splendid Grand Piano samples. If loading or
  // starting that instrument fails, use a lightweight oscillator piano instead.
  const MODULE_URL = "https://unpkg.com/smplr@1.0.0/dist/index.mjs";
  let context = null;
  let masterGain = null;
  let piano = null;
  let loadPromise = null;
  let soundfontFailed = false;
  let fallbackNoticeShown = false;
  let volume = 0.7;
  const activeVoices = new Set();

  try {
    const saved = localStorage.getItem("pianoquest_master_volume_v1");
    if (saved !== null && saved !== "") volume = Math.max(0, Math.min(1, Number(saved)));
  } catch (_) {}

  function setStatus(message, error = false) {
    const output = document.getElementById("piano-audio-status");
    if (!output) return;
    output.textContent = message;
    output.classList.toggle("is-error", Boolean(error));
  }

  function getContext() {
    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType) throw new Error("Web Audio is not supported in this browser.");
    if (!context || context.state === "closed") {
      context = new AudioContextType();
      masterGain = context.createGain();
      masterGain.gain.value = volume;
      masterGain.connect(context.destination);
    }
    return context;
  }

  function reportSoundfontFailure(error) {
    soundfontFailed = true;
    if (fallbackNoticeShown) return;
    fallbackNoticeShown = true;
    console.warn("PianoQuest sampled piano unavailable; switching to oscillator backup:", error);
    setStatus("Sampled piano unavailable — using synthesized backup.", false);
  }

  function load() {
    if (soundfontFailed) {
      return Promise.reject(new Error("Sampled piano loading previously failed."));
    }
    if (loadPromise) return loadPromise;
    loadPromise = Promise.resolve().then(() => {
      const ctx = getContext();
      setStatus("Loading sampled grand piano…");
      return import(MODULE_URL).then(module => {
        if (typeof module.SplendidGrandPiano !== "function") {
          throw new Error("The sampled piano instrument could not be found.");
        }

        // smplr's CacheStorage persists fetched piano samples in the browser's
        // Cache API, so returning visitors can reuse them rather than downloading
        // the full sample set again. If the browser blocks persistent storage
        // (for example, on an insecure origin), continue with normal loading.
        const instrumentOptions = {
          destination: masterGain,
          // Keep note-off responsive; the sampled piano's default 0.5s release
          // was too long for the interactive keyboard and live performance view.
          decayTime: 0.15,
          onLoadProgress: ({ loaded, total }) => {
            setStatus("Loading sampled grand piano… " + loaded + "/" + total);
          }
        };
        if (typeof module.CacheStorage === "function") {
          try {
            instrumentOptions.storage = module.CacheStorage();
          } catch (error) {
            console.warn("Persistent piano sample cache unavailable; loading samples normally:", error);
          }
        }

        piano = module.SplendidGrandPiano(ctx, instrumentOptions);
        return piano.ready.then(() => {
          setStatus("Sampled grand piano ready.");
          return piano;
        });
      });
    }).catch(error => {
      reportSoundfontFailure(error);
      loadPromise = null;
      throw error;
    });
    return loadPromise;
  }

  function clampVelocity(value) {
    return Math.max(1, Math.min(127, Math.round(Number(value) || 96)));
  }

  // Approximate the acoustic ring-down of a concert grand with the dampers
  // lifted: roughly 40s in the bass, 10s around C4, and 3s around top C.
  // Interpolate logarithmically so every pitch gets its own finite lifetime.
  function maxPianoRingSeconds(note) {
    const pitch = Math.max(21, Math.min(108, Number(note) || 60));
    const anchors = [
      { note: 21, seconds: 40 },
      { note: 60, seconds: 10 },
      { note: 108, seconds: 3 }
    ];
    for (let i = 0; i < anchors.length - 1; i++) {
      const low = anchors[i], high = anchors[i + 1];
      if (pitch <= high.note) {
        const ratio = (pitch - low.note) / (high.note - low.note);
        return Math.exp(Math.log(low.seconds) + ratio * (Math.log(high.seconds) - Math.log(low.seconds)));
      }
    }
    return anchors[anchors.length - 1].seconds;
  }

  function notifyStopped(voice) {
    if (typeof voice.onStopped === "function") {
      try { voice.onStopped(); } catch (error) { console.warn("Piano voice cleanup failed:", error); }
    }
  }

  function createOscillatorVoice(note, velocity, startAt, ctx) {
    const strength = clampVelocity(velocity) / 127;
    const peak = Math.max(0.0002, 0.19 * strength);
    const envelope = ctx.createGain();
    const oscillators = [];
    envelope.gain.setValueAtTime(0.0001, startAt);
    envelope.gain.exponentialRampToValueAtTime(peak, startAt + 0.015);
    envelope.gain.setTargetAtTime(Math.max(0.0001, peak * 0.56), startAt + 0.06, 0.28);
    envelope.connect(masterGain);

    const fundamental = 440 * Math.pow(2, (note - 69) / 12);
    [[1, "triangle", 1], [2, "sine", 0.15], [3, "sine", 0.045]].forEach(([multiple, type, level]) => {
      const oscillator = ctx.createOscillator();
      const partialGain = ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(fundamental * multiple, startAt);
      partialGain.gain.value = level;
      oscillator.connect(partialGain);
      partialGain.connect(envelope);
      oscillator.start(startAt);
      oscillators.push(oscillator);
    });

    let stopped = false;
    return {
      stop() {
        if (stopped) return;
        stopped = true;
        const releaseAt = Math.max(ctx.currentTime, startAt);
        try {
          envelope.gain.cancelScheduledValues(releaseAt);
          envelope.gain.setValueAtTime(Math.max(0.0001, envelope.gain.value), releaseAt);
          envelope.gain.exponentialRampToValueAtTime(0.0001, releaseAt + 0.18);
          oscillators.forEach(oscillator => oscillator.stop(releaseAt + 0.2));
        } catch (_) {}
        window.setTimeout(() => {
          try { envelope.disconnect(); } catch (_) {}
          oscillators.forEach(oscillator => {
            try { oscillator.disconnect(); } catch (_) {}
          });
        }, Math.max(0, (releaseAt - ctx.currentTime + 0.35) * 1000));
      }
    };
  }

  function startFallback(voice, note, velocity, requestedTime, duration, ctx, error) {
    reportSoundfontFailure(error);
    if (voice.stopped) return;
    const startAt = Math.max(requestedTime, ctx.currentTime + 0.005);
    voice.fallbackVoice = createOscillatorVoice(note, velocity, startAt, ctx);
    const maxDuration = maxPianoRingSeconds(note);
    if (duration > 0) {
      const stopAfter = Math.min(duration, maxDuration);
      const delayMs = Math.max(0, startAt - ctx.currentTime + stopAfter) * 1000;
      voice.fallbackTimer = window.setTimeout(() => voice.stop(), delayMs);
    } else {
      const delayMs = Math.max(0, startAt - ctx.currentTime + maxDuration) * 1000;
      voice.maxTimer = window.setTimeout(() => voice.stop(), delayMs);
    }
  }

  function startNote(note, velocity = 96, options = {}) {
    const midiNote = Math.max(0, Math.min(127, Math.round(Number(note) || 0)));
    let ctx;
    try {
      ctx = getContext();
    } catch (error) {
      setStatus(error.message || "Piano audio is unavailable.", true);
      return { stop() {} };
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const delay = Math.max(0, Number(options.startDelay) || 0);
    const requestedTime = Number.isFinite(Number(options.time))
      ? Math.max(ctx.currentTime, Number(options.time))
      : ctx.currentTime + delay;
    const duration = Math.max(0, Number(options.duration) || 0);
    const voice = {
      note: midiNote,
      stopped: false,
      stopHandle: null,
      fallbackVoice: null,
      fallbackTimer: null,
      maxTimer: null,
      cleanupTimer: null,
      onStopped: null,
      stop() {
        if (voice.stopped) return;
        voice.stopped = true;
        if (voice.fallbackTimer !== null) window.clearTimeout(voice.fallbackTimer);
        if (voice.maxTimer !== null) window.clearTimeout(voice.maxTimer);
        if (voice.cleanupTimer !== null) window.clearTimeout(voice.cleanupTimer);
        try {
          // Smplr 1.0.0's returned stop function accepts a numeric time, not
          // an options object. Passing { time } silently failed to stop the
          // source, so short key presses could ring until the sample ended.
          if (voice.stopHandle) voice.stopHandle(ctx.currentTime);
          if (voice.fallbackVoice) voice.fallbackVoice.stop();
        } catch (_) {}
        activeVoices.delete(voice);
        notifyStopped(voice);
      }
    };
    activeVoices.add(voice);

    if (soundfontFailed) {
      startFallback(voice, midiNote, velocity, requestedTime, duration, ctx);
      return voice;
    }

    load().then(instrument => {
      if (voice.stopped) return;
      const startAt = Math.max(requestedTime, ctx.currentTime + 0.005);
      const maxDuration = maxPianoRingSeconds(midiNote);
      const scheduledDuration = duration > 0 ? Math.min(duration, maxDuration) : 0;
      const args = { note: midiNote, velocity: clampVelocity(velocity), time: startAt };
      if (scheduledDuration > 0) args.duration = scheduledDuration;
      voice.stopHandle = instrument.start(args);
      if (voice.stopped && voice.stopHandle) {
        voice.stopHandle({ time: ctx.currentTime });
      } else if (scheduledDuration > 0) {
        const cleanupDelay = Math.max(0, startAt - ctx.currentTime + scheduledDuration + 2);
        voice.cleanupTimer = window.setTimeout(() => {
          if (voice.stopped) return;
          voice.stopped = true;
          activeVoices.delete(voice);
          notifyStopped(voice);
        }, cleanupDelay * 1000);
      } else {
        // Even a held key or stuck pedal cannot keep a voice alive forever.
        const maxDelay = Math.max(0, startAt - ctx.currentTime + maxDuration) * 1000;
        voice.maxTimer = window.setTimeout(() => voice.stop(), maxDelay);
      }
    }).catch(error => {
      startFallback(voice, midiNote, velocity, requestedTime, duration, ctx, error);
    });

    return voice;
  }

  function setVolume(value) {
    volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (masterGain && context) {
      masterGain.gain.setTargetAtTime(volume, context.currentTime, 0.025);
    }
  }

  function stopAll() {
    Array.from(activeVoices).forEach(voice => voice.stop());
    if (piano) {
      try { piano.stop(); } catch (_) {}
    }
  }

  // Welcome new visitors only when the smplr sample cache is missing or empty.
  // smplr's CacheStorage uses the "smplr" cache name by default.
  const welcomeCacheCheckSupported = Boolean(window.caches && typeof window.caches.keys === "function");
  let welcomeCacheCheckFailed = !welcomeCacheCheckSupported;
  const welcomeDialog = document.getElementById("soundfont-welcome-modal");
  const welcomeStartButton = document.getElementById("soundfont-welcome-start");
  const welcomeDismissedKey = "pianoquest_soundfont_welcome_dismissed_v1";

  function dismissWelcome() {
    if (!welcomeCacheCheckSupported || welcomeCacheCheckFailed) {
      try { localStorage.setItem(welcomeDismissedKey, "1"); } catch (_) {}
    }
    if (welcomeDialog?.open) welcomeDialog.close();
  }
  welcomeStartButton?.addEventListener("click", dismissWelcome);
  welcomeDialog?.addEventListener("cancel", () => {
    if (!welcomeCacheCheckSupported || welcomeCacheCheckFailed) {
      try { localStorage.setItem(welcomeDismissedKey, "1"); } catch (_) {}
    }
  });

  async function hasSavedGrandPianoSamples() {
    if (!welcomeCacheCheckSupported) return null;
    try {
      const names = await window.caches.keys();
      if (!names.includes("smplr")) return false;
      const cache = await window.caches.open("smplr");
      const entries = await cache.keys();
      return entries.length > 0;
    } catch (_) {
      welcomeCacheCheckFailed = true;
      return null;
    }
  }

  async function showFirstVisitWelcome() {
    if (!welcomeDialog || typeof welcomeDialog.showModal !== "function") return;
    const cached = await hasSavedGrandPianoSamples();
    if (cached === true) return;
    if (cached === null) {
      try { if (localStorage.getItem(welcomeDismissedKey) === "1") return; } catch (_) {}
    }
    if (!welcomeDialog.open) welcomeDialog.showModal();
  }
  showFirstVisitWelcome();

  window.PianoQuestSoundfont = {
    preload() { return load().catch(() => null); },
    startNote,
    setVolume,
    stopAll,
    get ready() { return load(); },
    get currentTime() { return context ? context.currentTime : 0; },
    maxRingSeconds: maxPianoRingSeconds,
    get isReady() { return Boolean(piano && !soundfontFailed); },
    get usingFallback() { return soundfontFailed; }
  };
})();