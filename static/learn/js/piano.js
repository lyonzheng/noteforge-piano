(() => {
  const container = document.getElementById("piano-keyboard");
  if (!container) return;
  const practiceRoot = document.getElementById("practice-app");
  const freePlay = practiceRoot?.dataset.mode === "free-play";
  const FIRST = freePlay ? 21 : 48;
  const LAST = freePlay ? 108 : 77;
  const WHITE = new Set([0, 2, 4, 5, 7, 9, 11]);
  const names = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const keys = new Map();
  const whiteCount = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i).filter(n => WHITE.has(n % 12)).length;
  const voices = new Map();
  const sustainedVoices = [];
  const externalActive = new Set();
  const computerHeld = new Map();
  const pointerHeld = new Map();
  const buttonHeld = new Set();
  const computerMap = ["a","w","s","e","d","f","t","g","y","h","u","j","k","o","l","p",";"];
  let sustainDown = false, octave = 4;
  const noteName = n => names[n % 12] + (Math.floor(n / 12) - 1);
  const $ = id => document.getElementById(id);

  function forgetVoice(voice) {
    voices.forEach((list, note) => {
      const index = list.indexOf(voice);
      if (index >= 0) list.splice(index, 1);
      if (!list.length) voices.delete(note);
    });
    const sustainedIndex = sustainedVoices.indexOf(voice);
    if (sustainedIndex >= 0) sustainedVoices.splice(sustainedIndex, 1);
  }
  function playTone(n, velocity = 96, source = "virtual") {
    if (source !== "virtual") return;
    const soundfont = window.PianoQuestSoundfont;
    if (!soundfont) return;
    const voice = soundfont.startNote(n, velocity);
    if (!voice) return;
    voice.onStopped = () => forgetVoice(voice);
    const list = voices.get(n) || [];
    list.push(voice);
    voices.set(n, list);
  }
  function releaseVoice(voice) {
    if (!voice || typeof voice.stop !== "function") return;
    voice.stop();
  }
  function releaseNoteAudio(n) {
    const list = voices.get(n);
    if (!list?.length) return;
    const voice = list.pop();
    if (!list.length) voices.delete(n);
    if (sustainDown) sustainedVoices.push(voice);
    else releaseVoice(voice);
  }
  function releaseSustainedVoices() {
    const releasing = sustainedVoices.splice(0);
    releasing.forEach(releaseVoice);
  }
  function setSustain(down) {
    sustainDown = Boolean(down);
    if (!sustainDown) {
      releaseSustainedVoices();
    }
    const button = $("piano-sustain-toggle");
    if (button) {
      button.setAttribute("aria-pressed", String(sustainDown));
      button.textContent = "Sustain: " + (sustainDown ? "On" : "Off");
    }
    window.dispatchEvent(new CustomEvent("pianoquest:pedal", {
      detail: { controller: 64, value: sustainDown ? 127 : 0, channel: 0, source: "virtual", pressed: sustainDown }
    }));
  }
  function emit(n, velocity = 96) {
    playTone(n, velocity);
    window.dispatchEvent(new CustomEvent("pianoquest:note", {
      detail: { note: n, velocity, channel: 0, source: "virtual", name: noteName(n) }
    }));
  }
  function release(n) {
    releaseNoteAudio(n);
    window.dispatchEvent(new CustomEvent("pianoquest:note-off", {
      detail: { note: n, velocity: 0, channel: 0, source: "virtual", name: noteName(n) }
    }));
  }
  function octaveLabel() {
    const first = (octave + 1) * 12;
    return noteName(first) + "–" + noteName(Math.min(107, first + computerMap.length - 1));
  }
  function setOctave(next) {
    octave = Math.max(1, Math.min(7, Number(next) || 4));
    const output = $("piano-octave-value");
    if (output) output.textContent = octaveLabel();
  }
  function isTypingTarget(target) {
    return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
  }

  function refreshVirtualKey(note) {
    const heldByComputer = Array.from(computerHeld.values()).includes(note);
    const heldByPointer = Array.from(pointerHeld.values()).includes(note);
    const heldByButton = buttonHeld.has(note);
    const heldExternally = externalActive.has(note);
    const key = keys.get(note);
    if (key) key.classList.toggle("active",
      heldByComputer || heldByPointer || heldByButton || heldExternally);
  }
  function beginPointerNote(pointerId, note) {
    if (pointerHeld.has(pointerId)) {
      changePointerNote(pointerId, note);
      return;
    }
    pointerHeld.set(pointerId, note);
    refreshVirtualKey(note);
    emit(note);
  }
  function changePointerNote(pointerId, nextNote) {
    if (!pointerHeld.has(pointerId)) return;
    const previousNote = pointerHeld.get(pointerId);
    if (previousNote === nextNote) return;
    if (previousNote !== null && previousNote !== undefined) {
      pointerHeld.set(pointerId, null);
      refreshVirtualKey(previousNote);
      release(previousNote);
    }
    if (nextNote === null || nextNote === undefined) {
      pointerHeld.set(pointerId, null);
      return;
    }
    pointerHeld.set(pointerId, nextNote);
    refreshVirtualKey(nextNote);
    emit(nextNote);
  }
  function endPointerNote(pointerId) {
    if (!pointerHeld.has(pointerId)) return;
    const note = pointerHeld.get(pointerId);
    pointerHeld.delete(pointerId);
    if (note !== null && note !== undefined) {
      refreshVirtualKey(note);
      release(note);
    }
  }
  function getPointerNote(event) {
    const target = document.elementFromPoint(event.clientX, event.clientY);
    const key = target?.closest?.(".piano-key");
    if (!key || !container.contains(key)) return null;
    const note = Number(key.dataset.note);
    return Number.isFinite(note) ? note : null;
  }

  for (let n = FIRST; n <= LAST; n++) {
    const white = WHITE.has(n % 12);
    const key = document.createElement("button");
    key.type = "button";
    key.className = "piano-key " + (white ? "white" : "black");
    key.dataset.note = String(n);
    key.setAttribute("aria-label", noteName(n));
    if (white) {
      key.textContent = freePlay ? (n % 12 === 0 ? noteName(n) : "") : noteName(n);
      container.appendChild(key);
    } else {
      const before = Array.from({ length: n - FIRST }, (_, i) => FIRST + i)
        .filter(v => WHITE.has(v % 12)).length;
      key.style.left = (before / whiteCount * 100) + "%";
      key.style.width = (100 / whiteCount * .58) + "%";
      container.appendChild(key);
    }
    keys.set(n, key);
    key.addEventListener("pointerdown", event => {
      event.preventDefault();
      beginPointerNote(event.pointerId, n);
    });
    key.addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
        buttonHeld.add(n);
        refreshVirtualKey(n);
        emit(n);
      }
    });
    key.addEventListener("keyup", e => {
      if (e.key !== "Enter" && e.key !== " ") return;
      buttonHeld.delete(n);
      refreshVirtualKey(n);
      release(n);
    });
  }

  document.addEventListener("pointermove", event => {
    if (!pointerHeld.has(event.pointerId)) return;
    changePointerNote(event.pointerId, getPointerNote(event));
  });
  document.addEventListener("pointerup", event => endPointerNote(event.pointerId));
  document.addEventListener("pointercancel", event => endPointerNote(event.pointerId));
  window.addEventListener("blur", () => {
    const computerNotes = Array.from(computerHeld.values());
    computerHeld.clear();
    computerNotes.forEach(note => {
      refreshVirtualKey(note);
      release(note);
    });
    Array.from(pointerHeld.keys()).forEach(endPointerNote);
    buttonHeld.forEach(note => release(note));
    const buttonNotes = Array.from(buttonHeld);
    buttonHeld.clear();
    buttonNotes.forEach(refreshVirtualKey);
  });

  $("piano-master-volume")?.addEventListener("input", event => {
    const value = Math.max(0, Math.min(1, Number(event.target.value)));
    window.PianoQuestSoundfont?.setVolume(value);
    const output = $("piano-master-volume-value");
    if (output) output.textContent = Math.round(value * 100) + "%";
    try { localStorage.setItem("pianoquest_master_volume_v1", String(value)); } catch (_) {}
  });
  try {
    const savedVolume = localStorage.getItem("pianoquest_master_volume_v1");
    if (savedVolume !== null && $("piano-master-volume")) $("piano-master-volume").value = String(Math.max(0, Math.min(1, Number(savedVolume) || 0)));
  } catch (_) {}
  $("piano-master-volume")?.dispatchEvent(new Event("input"));
  $("piano-sustain-toggle")?.addEventListener("click", () => setSustain(!sustainDown));
  $("piano-octave-down")?.addEventListener("click", () => setOctave(octave - 1));
  $("piano-octave-up")?.addEventListener("click", () => setOctave(octave + 1));
  // Computer-key note entry is disabled; input is pointer-based or external MIDI.
  
  window.PianoQuestSoundfont?.preload();
  window.addEventListener("pianoquest:pedal", event => {
    const detail = event.detail || {};
    // Uploaded MIDI has its own channel-scoped sustain handling in the file
    // player. It must not hold notes played independently on the live keyboard.
    if (detail.source === "virtual" || detail.source === "midi-file") return;
    if (Number(detail.controller) === 64) {
      sustainDown = Boolean(detail.pressed ?? Number(detail.value) >= 64);
      if (!sustainDown) {
        releaseSustainedVoices();
      }
      const button = $("piano-sustain-toggle");
      if (button) {
        button.setAttribute("aria-pressed", String(sustainDown));
        button.textContent = "Sustain: " + (sustainDown ? "On" : "Off");
      }
    }
  });

  window.PianoQuestPiano = {
    noteName,
    setActive(n, active) {
      const note = Number(n);
      if (!Number.isFinite(note)) return;
      if (active) externalActive.add(note);
      else externalActive.delete(note);
      refreshVirtualKey(note);
    },
    markCorrect(n) {
      const key = keys.get(n);
      if (key) {
        key.classList.add("correct");
        window.setTimeout(() => key.classList.remove("correct"), 550);
      }
    },
    setVolume(value) {
      const volume = Math.max(0, Math.min(1, Number(value) || 0));
      window.PianoQuestSoundfont?.setVolume(volume);
      if ($("piano-master-volume")) $("piano-master-volume").value = String(volume);
    },
    setSustain
  };
})();