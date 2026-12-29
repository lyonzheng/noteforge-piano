(() => {
  const root = document.getElementById("practice-app");
  if (!root || root.dataset.mode !== "free-play") return;
  const input = document.getElementById("visualizer-midi-file");
  const filename = document.getElementById("visualizer-midi-filename");
  const status = document.getElementById("visualizer-midi-status");
  const toggle = document.getElementById("midi-file-toggle");
  const stop = document.getElementById("midi-file-stop");
  const speed = document.getElementById("midi-file-speed");
  const loop = document.getElementById("midi-file-loop");
  const position = document.getElementById("midi-file-position");
  const timeOutput = document.getElementById("midi-file-time");
  const trackControls = document.getElementById("midi-track-controls");
  const trackList = document.getElementById("midi-track-list");
  const metronomeEnabled = document.getElementById("midi-metronome-enabled");
  const metronomeBpm = document.getElementById("midi-metronome-bpm");
  const countIn = document.getElementById("midi-count-in");
  const transpose = document.getElementById("midi-file-transpose");
  if (!input || !filename || !status || !toggle || !stop) return;

  let loadedName = "";
  let parsedSequence = null;
  let selectedTracks = new Set();
  let soloTrack = null;
  let countInTimer = null;
  let metronomeTimer = null;
  let metronomeNextAt = 0;
  let metronomeBeat = 0;
  let audioContext = null;
  let masterGain = null;
  const activeVoices = new Map();
  const allVoices = new Set();
  const sustainedChannels = new Set();
  const deferredReleases = new Map();

  function audioKey(channel, note) { return String(Number(channel) || 0) + ":" + String(Number(note)); }
  function ensureAudioContext() {
    const AudioContextType = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextType) throw new Error("This browser does not support MIDI audio playback.");
    if (!audioContext || audioContext.state === "closed") {
      audioContext = new AudioContextType();
      masterGain = audioContext.createGain();
      masterGain.gain.value = Number(document.getElementById("piano-master-volume")?.value ?? 0.7);
      masterGain.connect(audioContext.destination);
    }
    return audioContext.state === "suspended" ? audioContext.resume() : Promise.resolve();
  }
  function forgetVoice(voice) {
    allVoices.delete(voice);
    const key = audioKey(voice.channel, voice.note);
    const stack = activeVoices.get(key);
    if (stack) {
      const index = stack.indexOf(voice);
      if (index >= 0) stack.splice(index, 1);
      if (!stack.length) activeVoices.delete(key);
    }
    for (const [channel, pending] of Array.from(deferredReleases.entries())) {
      const remaining = pending.filter(item => item !== voice);
      if (remaining.length) deferredReleases.set(channel, remaining);
      else deferredReleases.delete(channel);
    }
  }
  function releaseVoice(voice, immediate = false) {
    if (!voice || voice.released) return;
    voice.released = true;
    if (voice.sampledVoice) {
      try { voice.sampledVoice.stop(); } catch (_) {}
      forgetVoice(voice);
      return;
    }
    if (!audioContext) { forgetVoice(voice); return; }
    const time = audioContext.currentTime;
    const end = time + (immediate ? 0.035 : 0.2);
    try {
      voice.envelope.gain.cancelScheduledValues(time);
      voice.envelope.gain.setTargetAtTime(0.0001, time, immediate ? 0.008 : 0.055);
      voice.oscillators.forEach(oscillator => oscillator.stop(end));
    } catch (_) {}
    forgetVoice(voice);
  }
  function stopMetronome() {
    if (metronomeTimer !== null) window.clearTimeout(metronomeTimer);
    metronomeTimer = null;
    metronomeNextAt = 0;
    metronomeBeat = 0;
  }
  function clickMetronome(accent = false, force = false) {
    if (!metronomeEnabled?.checked && !force) return;
    try {
      if (!audioContext || audioContext.state === "closed") {
        const AudioContextType = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextType) return;
        audioContext = new AudioContextType();
        masterGain = audioContext.createGain();
        masterGain.gain.value = Number(document.getElementById("piano-master-volume")?.value ?? 0.7);
        masterGain.connect(audioContext.destination);
      }
      if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
      const now = audioContext.currentTime;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(accent ? 1400 : 950, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(accent ? 0.18 : 0.10, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      oscillator.connect(gain); gain.connect(masterGain);
      oscillator.start(now); oscillator.stop(now + 0.06);
    } catch (_) {}
  }
  function scheduleMetronome() {
    stopMetronome();
    if (!metronomeEnabled?.checked) return;
    const bpm = Math.max(40, Math.min(240, Number(metronomeBpm?.value) || 80));
    const interval = 60000 / bpm;
    metronomeNextAt = performance.now();
    const tick = () => {
      if (!metronomeEnabled?.checked) { stopMetronome(); return; }
      const now = performance.now();
      if (now + 2 >= metronomeNextAt) {
        clickMetronome(metronomeBeat % 4 === 0);
        metronomeBeat++;
        metronomeNextAt += interval;
        if (now - metronomeNextAt > interval) metronomeNextAt = now + interval;
      }
      metronomeTimer = window.setTimeout(tick, Math.max(5, Math.min(25, metronomeNextAt - performance.now())));
    };
    tick();
  }
  function stopAllMidiAudio() {
    // Flush every MIDI-file sustain channel first. The visualizer's pause path
    // sends pedal events for display, while this audio handler tracks CC64
    // separately; broadcast pedal-up so deferred voices cannot survive a pause.
    for (const channel of Array.from(sustainedChannels)) {
      window.dispatchEvent(new CustomEvent("pianoquest:control-change", {
        detail: { controller: 64, value: 0, channel, source: "midi-file" }
      }));
    }
    allVoices.forEach(voice => releaseVoice(voice, true));
    allVoices.clear();
    activeVoices.clear();
    sustainedChannels.clear();
    deferredReleases.clear();
  }
  function playMidiNote(detail) {
    if (detail.source !== "midi-file" || !document.getElementById("midi-file-audio")?.checked) return;
    const note = Number(detail.note);
    const channel = Number(detail.channel) || 0;
    const soundfont = window.PianoQuestSoundfont;
    if (!soundfont) return;
    const sampledVoice = soundfont.startNote(note, detail.velocity);
    const voice = { channel, note, sampledVoice, released: false };
    sampledVoice.onStopped = () => forgetVoice(voice);
    const key = audioKey(channel, note);
    const stack = activeVoices.get(key) || [];
    stack.push(voice);
    activeVoices.set(key, stack);
    allVoices.add(voice);
  }
  function releaseMidiNote(detail) {
    if (detail.source !== "midi-file") return;
    const key = audioKey(detail.channel, detail.note);
    const stack = activeVoices.get(key);
    if (!stack?.length) return;
    const voice = stack.pop();
    if (!stack.length) activeVoices.delete(key);
    const channel = Number(detail.channel) || 0;
    if (sustainedChannels.has(channel)) {
      const pending = deferredReleases.get(channel) || [];
      pending.push(voice);
      deferredReleases.set(channel, pending);
    } else releaseVoice(voice);
  }
  function handleAudioControlChange(detail) {
    if (detail.source !== "midi-file" || Number(detail.controller) !== 64) return;
    const channel = Number(detail.channel) || 0;
    if (Number(detail.value) >= 64) {
      sustainedChannels.add(channel);
    } else {
      sustainedChannels.delete(channel);
      const pending = (deferredReleases.get(channel) || []).slice();
      deferredReleases.delete(channel);
      pending.forEach(voice => releaseVoice(voice));
    }
  }
  function setStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle("is-error", Boolean(error));
  }
  function formatTime(ms) {
    const seconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }
  function readText(view, offset, length) {
    let value = "";
    for (let i = 0; i < length; i++) value += String.fromCharCode(view.getUint8(offset + i));
    return value;
  }
  function parseMidiFile(buffer, fileName) {
    const view = new DataView(buffer);
    if (view.byteLength < 14 || readText(view, 0, 4) !== "MThd") {
      throw new Error("This file does not contain a valid Standard MIDI header.");
    }
    const headerLength = view.getUint32(4, false);
    const format = view.getUint16(8, false);
    const trackCount = view.getUint16(10, false);
    const division = view.getUint16(12, false);
    if (format > 1) throw new Error("Only Standard MIDI formats 0 and 1 are supported.");
    if (division & 0x8000) throw new Error("SMPTE-time-division MIDI files are not supported yet.");
    if (!division || !trackCount) throw new Error("The MIDI file has no timed tracks.");
    let offset = 8 + headerLength;
    let serial = 0;
    const events = [], tempoChanges = [];
    function readVLQ(state) {
      let value = 0, byte, count = 0;
      do {
        if (state.pos >= state.end || count++ > 4) throw new Error("The MIDI file contains an invalid variable-length value.");
        byte = view.getUint8(state.pos++);
        value = (value << 7) | (byte & 0x7f);
      } while (byte & 0x80);
      return value;
    }
    let tracksRead = 0;
    while (offset + 8 <= view.byteLength && tracksRead < trackCount) {
      const chunkName = readText(view, offset, 4);
      const chunkLength = view.getUint32(offset + 4, false);
      const chunkStart = offset + 8;
      const chunkEnd = chunkStart + chunkLength;
      if (chunkEnd > view.byteLength) throw new Error("The MIDI file ends unexpectedly inside a track.");
      offset = chunkEnd;
      if (chunkName !== "MTrk") continue;
      const trackIndex = tracksRead;
      tracksRead++;
      const state = { pos: chunkStart, end: chunkEnd };
      let tick = 0, runningStatus = 0;
      while (state.pos < state.end) {
        tick += readVLQ(state);
        if (state.pos >= state.end) break;
        let statusByte = view.getUint8(state.pos);
        if (statusByte & 0x80) {
          state.pos++;
          if (statusByte < 0xf0) runningStatus = statusByte;
        } else {
          if (!runningStatus) throw new Error("The MIDI track has invalid running status.");
          statusByte = runningStatus;
        }
        if (statusByte === 0xff) {
          if (state.pos >= state.end) break;
          const metaType = view.getUint8(state.pos++);
          const length = readVLQ(state);
          if (state.pos + length > state.end) throw new Error("A MIDI metadata event is incomplete.");
          if (metaType === 0x51 && length === 3) {
            const tempo = (view.getUint8(state.pos) << 16) |
              (view.getUint8(state.pos + 1) << 8) | view.getUint8(state.pos + 2);
            if (tempo > 0) tempoChanges.push({ tick, tempo, serial: serial++ });
          }
          state.pos += length;
          runningStatus = 0;
          if (metaType === 0x2f) break;
          continue;
        }
        if (statusByte === 0xf0 || statusByte === 0xf7) {
          const length = readVLQ(state);
          state.pos = Math.min(state.end, state.pos + length);
          runningStatus = 0;
          continue;
        }
        if (statusByte >= 0xf0) throw new Error("This MIDI file contains an unsupported system event.");
        const command = statusByte & 0xf0;
        const channel = statusByte & 0x0f;
        const bytesNeeded = command === 0xc0 || command === 0xd0 ? 1 : 2;
        if (state.pos + bytesNeeded > state.end) throw new Error("A MIDI note or control event is incomplete.");
        const first = view.getUint8(state.pos++);
        const second = bytesNeeded === 2 ? view.getUint8(state.pos++) : 0;
        let item = null;
        if (command === 0x90 && second > 0) item = { type: "on", note: first, velocity: second, channel, track: trackIndex, tick, serial: serial++ };
        else if (command === 0x80 || (command === 0x90 && second === 0)) item = { type: "off", note: first, velocity: 0, channel, track: trackIndex, tick, serial: serial++ };
        else if (command === 0xb0) item = { type: "cc", controller: first, value: second, channel, track: trackIndex, tick, serial: serial++ };
        if (item) events.push(item);
      }
    }
    if (!tracksRead) throw new Error("No MIDI tracks were found.");
    events.sort((a, b) => a.tick - b.tick || a.serial - b.serial);
    tempoChanges.sort((a, b) => a.tick - b.tick || a.serial - b.serial);
    const segments = [{ tick: 0, ms: 0, tempo: 500000 }];
    let cursorTick = 0, cursorMs = 0, tempo = 500000;
    for (const change of tempoChanges) {
      cursorMs += (change.tick - cursorTick) * tempo / division / 1000;
      cursorTick = change.tick;
      tempo = change.tempo;
      const existing = segments[segments.length - 1];
      if (existing.tick === cursorTick) {
        existing.ms = cursorMs;
        existing.tempo = tempo;
      } else segments.push({ tick: cursorTick, ms: cursorMs, tempo });
    }
    function tickToMs(tick) {
      let low = 0, high = segments.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (segments[middle].tick <= tick) low = middle;
        else high = middle - 1;
      }
      const segment = segments[low];
      return segment.ms + (tick - segment.tick) * segment.tempo / division / 1000;
    }
    const timedEvents = events.map(event => ({ ...event, timeMs: tickToMs(event.tick) }))
      .sort((a, b) => a.timeMs - b.timeMs || a.serial - b.serial);
    const lastTick = events.reduce((max, event) => Math.max(max, event.tick),
      tempoChanges.reduce((max, event) => Math.max(max, event.tick), 0));
    const fileDurationMs = tickToMs(lastTick);
    // Visual bars represent physical key-down time. Sustain CC64 is retained in
    // timedEvents for audio playback, but must not stretch bars to pedal-up.
    const notes = [], stacks = new Map();
    function noteKey(channel, note, track) { return String(track) + ":" + String(channel) + ":" + String(note); }
    function closeNote(note, atMs) { note.endMs = Math.max(note.startMs + 35, atMs); }
    for (const event of timedEvents) {
      if (event.type === "on") {
        const item = { note: event.note, channel: event.channel, track: event.track, velocity: event.velocity, startMs: event.timeMs, endMs: null };
        notes.push(item);
        const key = noteKey(event.channel, event.note, event.track);
        const list = stacks.get(key) || [];
        list.push(item);
        stacks.set(key, list);
      } else if (event.type === "off") {
        const key = noteKey(event.channel, event.note, event.track);
        const list = stacks.get(key);
        if (!list || !list.length) continue;
        const item = list.pop();
        if (!list.length) stacks.delete(key);
        closeNote(item, event.timeMs);
      }
    }
    notes.forEach(item => {
      if (item.endMs === null) closeNote(item, fileDurationMs || item.startMs + 500);
      if (item.endMs <= item.startMs) item.endMs = item.startMs + 35;
    });
    const durationMs = notes.reduce((max, item) => Math.max(max, item.endMs || 0), fileDurationMs);
    return { fileName, format, trackCount: tracksRead, division, durationMs, events: timedEvents, notes };
  }

  input.addEventListener("change", async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    toggle.disabled = true;
    stop.disabled = true;
    setStatus("Reading MIDI file…");
    if (file.size > 50 * 1024 * 1024) {
      setStatus("This file is larger than 50 MB. Choose a smaller MIDI file.", true);
      input.value = "";
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseMidiFile(buffer, file.name);
      if (!parsed.notes.length) throw new Error("No note events were found in this MIDI file.");
      if (!window.PianoQuestVisualizer) throw new Error("The visualizer is unavailable. Reload Free Play and try again.");
      parsedSequence = parsed;
      selectedTracks = new Set(Array.from({ length: parsed.trackCount }, (_, index) => index));
      soloTrack = null;
      renderTrackControls();
      loadSelectedTracks();
      loadedName = file.name;
      filename.textContent = file.name + " · " + parsed.notes.length + " notes · " + formatTime(parsed.durationMs);
      toggle.disabled = false;
      stop.disabled = false;
      toggle.textContent = "Play visualization";
      setStatus("Loaded locally. This plays the note visualization, not the MIDI file's audio.");
      syncButtons(window.PianoQuestVisualizer.getSequenceState());
    } catch (error) {
      loadedName = "";
      filename.textContent = "No file loaded";
      toggle.disabled = true;
      stop.disabled = true;
      setStatus(error?.message || "Could not read this MIDI file.", true);
    }
  });
  function loadSelectedTracks() {
    if (!parsedSequence || !window.PianoQuestVisualizer) return;
    const activeTracks = soloTrack === null ? selectedTracks : new Set([soloTrack]);
    const semitones = Number(transpose?.value) || 0;
    const filtered = {
      ...parsedSequence,
      events: parsedSequence.events
        .filter(event => activeTracks.has(event.track))
        .map(event => (event.type === "on" || event.type === "off")
          ? { ...event, note: event.note + semitones } : event)
        .filter(event => event.type === "cc" || (event.note >= 0 && event.note <= 127)),
      notes: parsedSequence.notes
        .filter(note => activeTracks.has(note.track))
        .map(note => ({ ...note, note: note.note + semitones }))
        .filter(note => note.note >= 0 && note.note <= 127)
    };
    window.PianoQuestVisualizer.loadSequence(filtered);
    stopAllMidiAudio();
    setStatus("Track selection updated. Playback restarted from the beginning.");
    syncButtons(window.PianoQuestVisualizer.getSequenceState());
  }
  function renderTrackControls() {
    if (!trackControls || !trackList || !parsedSequence) return;
    trackList.replaceChildren();
    for (let index = 0; index < parsedSequence.trackCount; index++) {
      const row = document.createElement("div");
      row.className = "midi-track-row";
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = selectedTracks.has(index);
      checkbox.disabled = soloTrack !== null;
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selectedTracks.add(index); else selectedTracks.delete(index);
        if (!selectedTracks.size) selectedTracks.add(index);
        renderTrackControls();
        loadSelectedTracks();
      });
      label.append(checkbox, document.createTextNode(" Track " + (index + 1)));
      const solo = document.createElement("button");
      solo.type = "button"; solo.className = "visualizer-action";
      solo.textContent = soloTrack === index ? "Unsolo" : "Solo";
      solo.setAttribute("aria-pressed", String(soloTrack === index));
      solo.addEventListener("click", () => {
        soloTrack = soloTrack === index ? null : index;
        renderTrackControls();
        loadSelectedTracks();
      });
      row.append(label, solo);
      trackList.appendChild(row);
    }
    trackControls.hidden = parsedSequence.trackCount < 2;
  }
  toggle.addEventListener("click", async () => {
    const visualizer = window.PianoQuestVisualizer;
    if (!visualizer) return;
    const state = visualizer.getSequenceState();
    if (state.playing) {
      visualizer.pauseSequence();
    } else {
      const audioToggle = document.getElementById("midi-file-audio");
      if (audioToggle?.checked) {
        try {
          await ensureAudioContext();
        } catch (error) {
          setStatus(error?.message || "Audio is unavailable in this browser.", true);
        }
      }
      const beats = Math.max(0, Math.min(8, Number(countIn?.value) || 0));
      if (beats > 0 && countIn && Number(countIn.value) > 0) {
        toggle.disabled = true;
        let remaining = beats;
        const bpm = Math.max(40, Math.min(240, Number(metronomeBpm?.value) || 80));
        const interval = 60000 / bpm;
        stopMetronome();
        const startPlayback = () => {
          countInTimer = null;
          if (metronomeEnabled?.checked) scheduleMetronome();
          visualizer.playSequence();
          syncButtons(visualizer.getSequenceState());
        };
        const countBeat = () => {
          clickMetronome(remaining === beats || remaining % 4 === 0, true);
          remaining--;
          if (remaining > 0) countInTimer = window.setTimeout(countBeat, interval);
          else countInTimer = window.setTimeout(startPlayback, interval);
        };
        countBeat();
        return;
      }
      visualizer.playSequence();
    }
    syncButtons(visualizer.getSequenceState());
  });
  stop.addEventListener("click", () => {
    if (countInTimer !== null) window.clearTimeout(countInTimer);
    countInTimer = null;
    stopMetronome();
    window.PianoQuestVisualizer?.stopSequence();
    syncButtons(window.PianoQuestVisualizer?.getSequenceState());
  });
  speed?.addEventListener("change", () => {
    window.PianoQuestVisualizer?.setSequenceRate(Number(speed.value));
  });
  metronomeEnabled?.addEventListener("change", () => {
    if (metronomeEnabled.checked) scheduleMetronome(); else stopMetronome();
  });
  metronomeBpm?.addEventListener("change", () => {
    const value = Math.max(40, Math.min(240, Number(metronomeBpm.value) || 80));
    metronomeBpm.value = String(value);
    if (metronomeEnabled?.checked) scheduleMetronome();
  });
  transpose?.addEventListener("change", loadSelectedTracks);
  loop?.addEventListener("change", () => {
    window.PianoQuestVisualizer?.setSequenceLoop(loop.checked);
  });
  position?.addEventListener("input", () => {
    const visualizer = window.PianoQuestVisualizer;
    if (!visualizer) return;
    stopAllMidiAudio();
    visualizer.seekSequence(Number(position.value));
    syncButtons(visualizer.getSequenceState());
  });
  function syncButtons(state) {
    if (!state || !state.loaded) {
      toggle.disabled = true; stop.disabled = true; toggle.textContent = "Play MIDI (audio + visuals)";
      if (position) { position.disabled = true; position.max = "0"; position.value = "0"; }
      if (timeOutput) timeOutput.textContent = "0:00 / 0:00";
      return;
    }
    toggle.disabled = false; stop.disabled = false;
    toggle.textContent = state.playing ? "Pause" :
      (state.ended || state.timeMs >= state.durationMs ? "Replay MIDI" :
        (state.timeMs > 0 ? "Resume MIDI" : "Play MIDI (audio + visuals)"));
    if (position) {
      position.disabled = false;
      position.max = String(Math.max(1, Math.round(state.durationMs)));
      if (document.activeElement !== position) position.value = String(Math.round(state.timeMs));
    }
    if (timeOutput) timeOutput.textContent = formatTime(state.timeMs) + " / " + formatTime(state.durationMs);
  }
  document.getElementById("piano-master-volume")?.addEventListener("input", event => {
    if (masterGain && audioContext) {
      masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1, Number(event.target.value) || 0)), audioContext.currentTime, 0.025);
    }
    window.PianoQuestSoundfont?.setVolume(event.target.value);
  });
  document.getElementById("midi-file-audio")?.addEventListener("change", event => {
    if (!event.target.checked) stopAllMidiAudio();
    else if (window.PianoQuestVisualizer?.getSequenceState().playing) {
      ensureAudioContext().catch(error => setStatus(error?.message || "Audio is unavailable.", true));
    }
  });
  window.addEventListener("pianoquest:note", event => playMidiNote(event.detail || {}));
  window.addEventListener("pianoquest:note-off", event => releaseMidiNote(event.detail || {}));
  window.addEventListener("pianoquest:control-change", event => handleAudioControlChange(event.detail || {}));
  window.addEventListener("pianoquest:midi-playback", event => {
    const state = event.detail || {};
    if (state.fileName && !loadedName) loadedName = state.fileName;
    syncButtons(state);
    if (!state.playing) stopAllMidiAudio();
    if (!state.playing && !state.ended) stopMetronome();
    if (state.ended) setStatus("MIDI playback complete.");
    else if (state.playing) setStatus("Playing MIDI audio + visuals · " + formatTime(state.timeMs) + " / " + formatTime(state.durationMs));
    else if (state.loaded) setStatus(state.timeMs > 0 ? "Playback paused at " + formatTime(state.timeMs) + "." : "MIDI loaded. Press Play to start audio and visualization.");
  });
})();