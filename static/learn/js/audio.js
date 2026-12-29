(() => {
  let scheduledVoices = [];
  const DEFAULT_VOLUME = 0.70;

  function stopScheduled() {
    scheduledVoices.forEach(voice => {
      try { voice.stop(); } catch (_) {}
    });
    scheduledVoices = [];
  }

  function playTone(midi, options = {}) {
    const duration = Math.max(0.25, Math.min(3, Number(options.duration) || 1));
    const volume = Math.max(0.05, Math.min(0.85, Number(options.volume) || DEFAULT_VOLUME));
    const startDelay = Math.max(0, Number(options.startDelay) || 0);
    const soundfont = window.PianoQuestSoundfont;
    if (!soundfont) throw new Error("Sampled piano audio is unavailable.");

    // Velocity controls the strike layer; the shared master gain sets output volume.
    const velocity = Math.max(1, Math.min(127, Math.round(96 * (volume / DEFAULT_VOLUME))));
    const start = soundfont.currentTime + 0.025 + startDelay;
    const voice = soundfont.startNote(midi, velocity, { time: start, duration });
    scheduledVoices.push(voice);
    return { start, end: start + duration, durationMs: duration * 1000, voice };
  }

  function playPair(firstMidi, secondMidi, options = {}) {
    stopScheduled();
    const duration = 1;
    const gap = Math.max(0, Math.min(3, Number(options.gap ?? 1)));
    const volume = Math.max(0.05, Math.min(0.85, Number(options.volume) || DEFAULT_VOLUME));
    const first = playTone(firstMidi, { duration, volume });
    playTone(secondMidi, { duration, startDelay: duration + gap, volume });
    return { durationMs: (duration * 2 + gap) * 1000, gapSeconds: gap, first, volume };
  }

  window.PianoQuestAudio = {
    playTone,
    playPair,
    stop: stopScheduled,
    get defaultVolume() { return DEFAULT_VOLUME; }
  };
})();