(() => {
  const root = document.getElementById("practice-app");
  if (!root || root.dataset.mode !== "free-play") return;

  const startButton = document.getElementById("midi-record-start");
  const stopButton = document.getElementById("midi-record-stop");
  const downloadButton = document.getElementById("midi-record-download");
  const replayButton = document.getElementById("midi-record-replay");
  const status = document.getElementById("midi-record-status");
  if (!startButton || !stopButton || !downloadButton || !status) return;

  const PPQ = 480;
  const MICROSECONDS_PER_QUARTER = 500000;
  let recording = false;
  let startedAt = 0;
  let events = [];
  let activeNotes = new Map();
  let activePedals = new Set();
  let lastCompletedNotes = 0;

  function channelOf(detail) {
    const channel = Number(detail.channel);
    return Number.isFinite(channel) ? Math.max(0, Math.min(15, Math.round(channel))) : 0;
  }
  function noteOf(detail) {
    const note = Number(detail.note);
    return Number.isFinite(note) ? Math.max(0, Math.min(127, Math.round(note))) : null;
  }
  function keyOf(detail) {
    return String(detail.source || "midi") + ":" + channelOf(detail) + ":" + noteOf(detail);
  }
  function elapsed() {
    return Math.max(0, performance.now() - startedAt);
  }
  function noteCount(items) {
    return items.filter(item => item.type === "on").length;
  }
  function setStatus(message, active) {
    status.textContent = message;
    status.classList.toggle("is-recording", Boolean(active));
  }
  function pressureCount(items) {
    return items.filter(item => item.type === "poly-pressure" || item.type === "channel-pressure").length;
  }
  function updateRecordingStatus() {
    const pressureEvents = pressureCount(events);
    const pressureText = pressureEvents ? " · " + pressureEvents + " pressure events" : "";
    setStatus("Recording · " + noteCount(events) + " notes captured" + pressureText + ". Note velocity and sustain pedal are recorded when the keyboard sends them.", true);
  }
  function startRecording() {
    recording = true;
    startedAt = performance.now();
    events = [];
    activeNotes = new Map();
    activePedals = new Set();
    lastCompletedNotes = 0;
    startButton.disabled = true;
    stopButton.disabled = false;
    downloadButton.disabled = true;
    if (replayButton) replayButton.disabled = true;
    updateRecordingStatus();
  }
  function closeNote(noteOn, timeMs) {
    events.push({
      type: "off",
      note: noteOn.note,
      channel: noteOn.channel,
      timeMs: Math.max(noteOn.timeMs + 1, timeMs),
      velocity: 0
    });
  }
  function stopRecording() {
    if (!recording) return;
    const stopAt = elapsed();
    activeNotes.forEach(stack => stack.forEach(noteOn => closeNote(noteOn, stopAt)));
    activeNotes.clear();
    // Always close a held sustain pedal in the exported file, including when
    // the user stops recording before sending a pedal-up message.
    activePedals.forEach(key => {
      const [channelText, source] = key.split(":");
      events.push({
        type: "cc", controller: 64, value: 0,
        channel: Math.max(0, Math.min(15, Number(channelText) || 0)),
        timeMs: stopAt, source: source || "midi"
      });
    });
    activePedals.clear();
    recording = false;
    lastCompletedNotes = noteCount(events);
    startButton.disabled = false;
    stopButton.disabled = true;
    downloadButton.disabled = lastCompletedNotes === 0;
    if (replayButton) replayButton.disabled = lastCompletedNotes === 0;
    if (lastCompletedNotes) {
      const pressureEvents = pressureCount(events);
      const sustainEvents = events.filter(item => item.type === "cc" && item.controller === 64).length;
      setStatus("Recording stopped · " + lastCompletedNotes + " notes, " + sustainEvents +
        " sustain-pedal events, and " + pressureEvents + " pressure events ready to export.", false);
    } else {
      setStatus("Recording stopped · no notes were captured. Start a new recording and play some notes.", false);
    }
  }
  function handleNoteOn(event) {
    if (!recording) return;
    const detail = event.detail || {};
    const note = noteOf(detail);
    if (note === null) return;
    const noteOn = {
      type: "on",
      note,
      channel: channelOf(detail),
      velocity: Math.max(1, Math.min(127, Math.round(Number(detail.velocity) || 96))),
      timeMs: elapsed(),
      source: String(detail.source || "midi")
    };
    events.push(noteOn);
    const key = keyOf(detail);
    const stack = activeNotes.get(key) || [];
    stack.push(noteOn);
    activeNotes.set(key, stack);
    updateRecordingStatus();
  }
  function handleNoteOff(event) {
    if (!recording) return;
    const detail = event.detail || {};
    const note = noteOf(detail);
    if (note === null) return;
    const key = keyOf(detail);
    const stack = activeNotes.get(key);
    if (!stack || !stack.length) return;
    const noteOn = stack.pop();
    if (!stack.length) activeNotes.delete(key);
    closeNote(noteOn, elapsed());
  }
  function variableLength(value) {
    let remaining = Math.max(0, Math.floor(value));
    const bytes = [remaining & 0x7f];
    while ((remaining >>= 7) > 0) bytes.unshift((remaining & 0x7f) | 0x80);
    return bytes;
  }
  function fourBytes(value) {
    return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  }
  function ascii(value) {
    return Array.from(value, char => char.charCodeAt(0));
  }
  function makeMidi(items) {
    const trackEvents = [{
      tick: 0,
      order: -1,
      bytes: [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20]
    }];
    items.forEach(item => {
      const tick = Math.max(0, Math.round(item.timeMs * PPQ / 500));
      const command = item.type === "cc" ? 0xb0
        : item.type === "on" ? 0x90
        : item.type === "off" ? 0x80
        : item.type === "poly-pressure" ? 0xa0 : 0xd0;
      const statusByte = command | item.channel;
      const order = item.type === "off" ? 0
        : item.type === "cc" ? 1
        : item.type === "on" ? 2 : 3;
      let bytes;
      if (item.type === "cc") bytes = [statusByte, item.controller, item.value];
      else if (item.type === "poly-pressure") bytes = [statusByte, item.note, item.pressure];
      else if (item.type === "channel-pressure") bytes = [statusByte, item.pressure];
      else bytes = [statusByte, item.note, item.type === "on" ? item.velocity : 0];
      trackEvents.push({ tick, order, bytes });
    });
    trackEvents.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const track = [];
    let previousTick = 0;
    trackEvents.forEach(item => {
      track.push(...variableLength(item.tick - previousTick), ...item.bytes);
      previousTick = item.tick;
    });
    track.push(0x00, 0xff, 0x2f, 0x00);
    const header = ascii("MThd").concat(fourBytes(6), 0x00, 0x00, 0x00, 0x01, (PPQ >> 8) & 255, PPQ & 255);
    const chunk = ascii("MTrk").concat(fourBytes(track.length), track);
    return new Uint8Array(header.concat(chunk));
  }
  function replayRecording() {
    if (recording || !noteCount(events) || !window.PianoQuestVisualizer) return;
    const sorted = events.filter(item => ["on", "off", "cc"].includes(item.type))
      .map((item, index) => ({ ...item, serial: index }))
      .sort((a, b) => a.timeMs - b.timeMs ||
        ((a.type === "off" ? 0 : a.type === "cc" ? 1 : 2) - (b.type === "off" ? 0 : b.type === "cc" ? 1 : 2)) ||
        a.serial - b.serial);
    const stacks = new Map(), notes = [];
    const keyOfEvent = item => String(item.channel) + ":" + String(item.note);
    sorted.forEach(item => {
      if (item.type === "on") {
        const note = { note: item.note, channel: item.channel, velocity: item.velocity, startMs: item.timeMs, endMs: null };
        notes.push(note);
        const key = keyOfEvent(item), stack = stacks.get(key) || [];
        stack.push(note); stacks.set(key, stack);
      } else if (item.type === "off") {
        const key = keyOfEvent(item), stack = stacks.get(key);
        if (stack?.length) {
          const note = stack.pop();
          note.endMs = Math.max(note.startMs + 35, item.timeMs);
          if (!stack.length) stacks.delete(key);
        }
      }
    });
    const durationMs = Math.max(0, ...sorted.map(item => item.timeMs), ...notes.map(item => item.endMs || item.startMs));
    notes.forEach(note => { if (note.endMs === null) note.endMs = Math.max(note.startMs + 35, durationMs); });
    const sequenceEvents = sorted.map(({ serial, ...item }) => item);
    window.PianoQuestVisualizer.loadSequence({
      fileName: "Recorded performance",
      recordedPerformance: true,
      defaultDirection: "down",
      durationMs,
      notes,
      events: sequenceEvents
    });
    const toggle = document.getElementById("midi-file-toggle");
    if (toggle) toggle.click();
    setStatus("Playing back your recorded performance.", false);
  }

  function downloadMidi() {
    if (recording || !noteCount(events)) return;
    const midi = makeMidi(events);
    const blob = new Blob([midi], { type: "audio/midi" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.href = url;
    link.download = "pianoquest-performance-" + stamp + ".mid";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    const sustainEvents = events.filter(item => item.type === "cc" && item.controller === 64).length;
    setStatus("MIDI file created · " + noteCount(events) + " notes, " + sustainEvents +
      " sustain-pedal events, and " + pressureCount(events) + " pressure events exported. Audio is not embedded in the MIDI file.", false);
  }

  startButton.addEventListener("click", startRecording);
  stopButton.addEventListener("click", stopRecording);
  downloadButton.addEventListener("click", downloadMidi);
  replayButton?.addEventListener("click", replayRecording);
  function handleControlChange(event) {
    if (!recording) return;
    const detail = event.detail || {};
    const controller = Number(detail.controller), value = Number(detail.value);
    if (!Number.isFinite(controller) || !Number.isFinite(value)) return;
    const channel = channelOf(detail);
    const normalizedController = Math.max(0, Math.min(127, Math.round(controller)));
    const normalizedValue = Math.max(0, Math.min(127, Math.round(value)));
    events.push({
      type: "cc",
      controller: normalizedController,
      value: normalizedValue,
      channel,
      timeMs: elapsed(),
      source: String(detail.source || "midi")
    });
    if (normalizedController === 64) {
      const key = String(channel) + ":" + String(detail.source || "midi");
      if (normalizedValue >= 64) activePedals.add(key);
      else activePedals.delete(key);
    }
  }
  function handlePressure(event) {
    if (!recording) return;
    const detail = event.detail || {};
    const pressure = Number(detail.pressure);
    if (!Number.isFinite(pressure)) return;
    const type = detail.type === "poly" ? "poly-pressure"
      : detail.type === "channel" ? "channel-pressure" : null;
    if (!type) return;
    const item = {
      type,
      pressure: Math.max(0, Math.min(127, Math.round(pressure))),
      channel: channelOf(detail),
      timeMs: elapsed(),
      source: String(detail.source || "midi")
    };
    if (type === "poly-pressure") {
      item.note = noteOf(detail);
      if (item.note === null) return;
    }
    events.push(item);
    updateRecordingStatus();
  }

  window.addEventListener("pianoquest:note", handleNoteOn);
  window.addEventListener("pianoquest:note-off", handleNoteOff);
  window.addEventListener("pianoquest:control-change", handleControlChange);
  window.addEventListener("pianoquest:pressure", handlePressure);
})();