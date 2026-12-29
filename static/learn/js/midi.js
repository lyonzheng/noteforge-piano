(() => {
  if (window.PianoQuestMIDI) return;
  const SUPPRESS_KEY = "pianoquest_midi_auto_prompt_suppressed_v1";
  const $ = id => document.getElementById(id);
  let access = null;
  let connecting = null;
  let permissionState = "unknown";
  let selectedInputId = "";
  try { selectedInputId = localStorage.getItem("pianoquest_midi_input_v1") || ""; } catch (_) {}
  const inputSelector = $("midi-input-select");
  inputSelector?.addEventListener("change", () => {
    selectedInputId = inputSelector.value || "";
    try { localStorage.setItem("pianoquest_midi_input_v1", selectedInputId); } catch (_) {}
    attachInputs();
  });
  function autoConnectEnabled() {
    return document.body?.dataset.midiAutoConnect !== "false";
  }
  function suppressed() { try { return localStorage.getItem(SUPPRESS_KEY) === "1"; } catch (_) { return false; } }
  function setSuppressed(value) { try { if (value) localStorage.setItem(SUPPRESS_KEY, "1"); else localStorage.removeItem(SUPPRESS_KEY); } catch (_) {} }
  function writeStatus(connected, heading, detail, retryLabel = "", unavailable = false) {
    const dot = $("global-midi-dot");
    if (dot) dot.classList.toggle("connected", Boolean(connected));
    const title = $("global-midi-title");
    if (title) title.textContent = heading;
    const retry = $("midi-retry");
    if (retry) {
      retry.hidden = !retryLabel;
      retry.textContent = retryLabel || "Enable MIDI";
      retry.disabled = Boolean(connecting);
    }
    const localDot = $("connection-dot");
    if (localDot) localDot.classList.toggle("connected", Boolean(connected));
    const localTitle = $("connection-title");
    if (localTitle) localTitle.textContent = heading.replace(/^MIDI:\s*/i, "");
    const localDetail = $("connection-detail");
    if (localDetail) localDetail.textContent = detail;
    const message = $("midi-message");
    if (message) message.textContent = detail;
    document.documentElement.dataset.pianoquestMidi = connected ? "connected" : (unavailable ? "unavailable" : "waiting");
  }
  function handleMessage(event) {
    const bytes = event.data || [];
    const statusByte = bytes[0] || 0, note = bytes[1], velocity = bytes[2] || 0;
    const command = statusByte & 0xf0;
    const channel = statusByte & 0x0f;
    if (command === 0xb0 && Number.isFinite(note)) {
      const detail = { controller: note, value: velocity, channel, source: "midi" };
      window.dispatchEvent(new CustomEvent("pianoquest:control-change", { detail }));
      return;
    }
    // MIDI note-on velocity already records the initial strike strength. Some
    // keyboards additionally send polyphonic or channel aftertouch while held.
    if (command === 0xa0 && Number.isFinite(note) && Number.isFinite(velocity)) {
      window.dispatchEvent(new CustomEvent("pianoquest:pressure", {
        detail: { type: "poly", note, pressure: velocity, channel, source: "midi" }
      }));
      return;
    }
    if (command === 0xd0 && Number.isFinite(note)) {
      window.dispatchEvent(new CustomEvent("pianoquest:pressure", {
        detail: { type: "channel", pressure: note, channel, source: "midi" }
      }));
      return;
    }
    const isOn = command === 0x90 && velocity > 0;
    const isOff = command === 0x80 || (command === 0x90 && velocity === 0);
    if ((!isOn && !isOff) || !Number.isFinite(note)) return;
    if (isOn) {
      window.PianoQuestPiano?.setActive(note, true);
      window.dispatchEvent(new CustomEvent("pianoquest:note", {
        detail: { note, velocity, channel, source: "midi",
          name: window.PianoQuestPiano?.noteName(note) || String(note) }
      }));
    } else {
      window.PianoQuestPiano?.setActive(note, false);
      window.dispatchEvent(new CustomEvent("pianoquest:note-off", {
        detail: { note, velocity, channel: statusByte & 0x0f, source: "midi",
          name: window.PianoQuestPiano?.noteName(note) || String(note) }
      }));
    }
  }
  function attachInputs() {
    if (!access) return;
    const allInputs = Array.from(access.inputs.values());
    const inputs = allInputs.filter(input => input.state === "connected");
    if (inputSelector) {
      const previous = selectedInputId;
      inputSelector.replaceChildren();
      const allOption = document.createElement("option");
      allOption.value = "";
      allOption.textContent = "All connected inputs";
      inputSelector.appendChild(allOption);
      inputs.forEach(input => {
        const option = document.createElement("option");
        option.value = input.id;
        option.textContent = input.name || ("MIDI device " + (input.id || ""));
        inputSelector.appendChild(option);
      });
      if (selectedInputId && !inputs.some(input => input.id === selectedInputId)) selectedInputId = "";
      inputSelector.value = selectedInputId;
      inputSelector.hidden = inputs.length < 2;
      inputSelector.disabled = inputs.length < 2;
      if (previous !== selectedInputId) {
        try { localStorage.setItem("pianoquest_midi_input_v1", selectedInputId); } catch (_) {}
      }
    }
    allInputs.forEach(input => {
      input.onmidimessage = input.state === "connected" && (!selectedInputId || input.id === selectedInputId)
        ? handleMessage : null;
    });
    const autoDetail = autoConnectEnabled() ? "auto-connect enabled" : "automatic connection is off in Profile settings";
    if (inputs.length) {
      const selected = inputs.find(input => input.id === selectedInputId);
      const names = selected ? [selected.name].filter(Boolean) : inputs.map(input => input.name).filter(Boolean);
      const deviceLabel = selected ? (selected.name || "Selected MIDI input")
        : (names.length === 1 ? names[0] : (inputs.length + " MIDI inputs available"));
      writeStatus(true, "MIDI: connected", deviceLabel + " · " + autoDetail);
    } else {
      writeStatus(false, "MIDI: enabled", "Waiting for a MIDI keyboard. Connect it and it should appear automatically while this page is open.");
    }
    window.dispatchEvent(new CustomEvent("pianoquest:midi-status", {
      detail: { authorized: true, inputs: inputs.length, connected: inputs.length > 0 }
    }));
  }
  async function connect(manual = false) {
    if (connecting) return connecting;
    if (!("requestMIDIAccess" in navigator)) {
      writeStatus(false, "MIDI: unsupported", "This browser doesn't offer Web MIDI. The virtual piano remains available.", "", true);
      return false;
    }
    if (!manual && !autoConnectEnabled()) {
      writeStatus(false, "MIDI: auto-connect off", "Automatic MIDI connection is disabled in Profile settings. Use Enable MIDI to connect manually.", "Enable MIDI");
      return false;
    }
    if (!manual && suppressed()) {
      writeStatus(false, "MIDI: needs permission", "Enable MIDI once to allow automatic reconnection on future page loads.", "Enable MIDI");
      return false;
    }
    connecting = (async () => {
      writeStatus(false, "MIDI: connecting…", "Checking browser MIDI permission.");
      try {
        access = await navigator.requestMIDIAccess({ sysex: false });
        permissionState = "granted";
        setSuppressed(false);
        access.onstatechange = attachInputs;
        attachInputs();
        return true;
      } catch (error) {
        console.warn("PianoQuest MIDI access was not granted:", error);
        if (error && (error.name === "NotAllowedError" || error.name === "SecurityError")) {
          permissionState = "denied";
          setSuppressed(true);
          writeStatus(false, "MIDI: permission needed",
            error.name === "SecurityError"
              ? "MIDI requires HTTPS or localhost and browser permission."
              : "Allow MIDI access in your browser once. PianoQuest will then reconnect automatically when enabled.",
            "Enable MIDI");
        } else {
          writeStatus(false, "MIDI: unavailable", "The browser couldn't access MIDI right now. Check browser support and retry.", "Retry MIDI", true);
        }
        window.dispatchEvent(new CustomEvent("pianoquest:midi-status", { detail: { authorized: false, error: error?.name || "unknown" } }));
        return false;
      } finally {
        connecting = null;
        const retry = $("midi-retry");
        if (retry) retry.disabled = false;
      }
    })();
    return connecting;
  }
  async function startup() {
    if (!("requestMIDIAccess" in navigator)) {
      writeStatus(false, "MIDI: unsupported", "Use the virtual piano or a browser with Web MIDI support.", "", true);
      return;
    }
    if (!autoConnectEnabled()) {
      writeStatus(false, "MIDI: auto-connect off", "Automatic MIDI connection is disabled in Profile settings. Use Enable MIDI to connect manually.", "Enable MIDI");
      return;
    }
    try {
      if (navigator.permissions?.query) {
        const permission = await navigator.permissions.query({ name: "midi", sysex: false });
        permissionState = permission.state;
        if (permission.state === "denied") {
          writeStatus(false, "MIDI: permission needed", "Allow MIDI for this site in browser settings, then enable it here.", "Enable MIDI");
          return;
        }
        if (permission.state === "granted") {
          setSuppressed(false);
          await connect(false);
          return;
        }
      }
    } catch (_) {
      // Not all browsers support querying MIDI permission; use the automatic request fallback.
    }
    if (suppressed()) {
      writeStatus(false, "MIDI: permission needed", "Enable MIDI once to allow automatic reconnection on future page loads.", "Enable MIDI");
      return;
    }
    // First visit: ask the browser once. A grant is normally remembered by that browser.
    await connect(false);
  }
  const retry = $("midi-retry");
  if (retry) retry.addEventListener("click", () => connect(true));
  window.PianoQuestMIDI = {
    reconnect: () => connect(true),
    get access() { return access; },
    get permissionState() { return permissionState; },
    get inputCount() { return access ? access.inputs.size : 0; },
  };
  writeStatus(false, "MIDI: starting…", "Checking whether this browser already allows MIDI.");
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startup, { once: true });
  else startup();
})();
