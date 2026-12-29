(() => {
  const root = document.getElementById("practice-app");
  const panel = document.getElementById("falling-notes-panel");
  const canvas = document.getElementById("falling-notes-canvas");
  const stage = canvas?.closest(".piano-visual-stage");
  const keyboard = document.getElementById("piano-keyboard");
  const expandButton = document.getElementById("visualizer-expand");
  const exitFullscreenButton = document.getElementById("visualizer-exit-fullscreen");
  const utilityToggle = document.getElementById("visualizer-utility-toggle");
  const utilityPanel = document.getElementById("visualizer-utility-panel");
  const utilityCloseButton = document.getElementById("visualizer-utility-close");
  const midiFileInput = document.getElementById("visualizer-midi-file");
  const midiFileLabel = document.querySelector('label[for="visualizer-midi-file"]');
  if (!root || root.dataset.mode !== "free-play" || !panel || !canvas || !stage || !keyboard) return;

  panel.hidden = false;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const FIRST_NOTE = 21, LAST_NOTE = 108;
  const WHITE = new Set([0, 2, 4, 5, 7, 9, 11]);
  const WHITE_COUNT = Array.from({ length: LAST_NOTE - FIRST_NOTE + 1 }, (_, i) => FIRST_NOTE + i)
    .filter(note => WHITE.has(note % 12)).length;
  const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
  const COLORS = ["#ff7692", "#ffa866", "#ffe17a", "#9de878", "#5ee1ce", "#6cbcff",
    "#8b9cff", "#b79bff", "#e49bff", "#ff9ad8", "#ffafaf", "#b6d9ff"];
  const OCTAVE_COLORS = ["#ff7a95", "#ffb45d", "#f4df5e", "#78dc92", "#42d8cf", "#5e9cff", "#bd8aff", "#ee83cf"];
  const options = {
    trails: document.getElementById("visualizer-trails"),
    glow: document.getElementById("visualizer-glow"),
    particles: document.getElementById("visualizer-particles"),
    rainbow: document.getElementById("visualizer-rainbow"),
    labels: document.getElementById("visualizer-labels"),
    direction: document.getElementById("visualizer-direction"),
    speed: document.getElementById("visualizer-speed"),
    theme: document.getElementById("visualizer-theme"),
    solidColor: document.getElementById("visualizer-solid-color"),
    whiteColor: document.getElementById("visualizer-white-color"),
    blackColor: document.getElementById("visualizer-black-color"),
    fade: document.getElementById("visualizer-fade"),
    pedalStatus: document.getElementById("visualizer-pedal-status"),
    showPedalStatus: document.getElementById("visualizer-show-pedal-status"),
    trailStyle: document.getElementById("visualizer-trail-style"),
    trailLength: document.getElementById("visualizer-trail-length"),
    trailOpacity: document.getElementById("visualizer-trail-opacity"),
    trailWidth: document.getElementById("visualizer-trail-width"),
    glowStrength: document.getElementById("visualizer-glow-strength"),
    glowColor: document.getElementById("visualizer-glow-color"),
    glowColorMode: document.getElementById("visualizer-glow-color-mode"),
    particleCount: document.getElementById("visualizer-particle-count"),
    particleSize: document.getElementById("visualizer-particle-size"),
    particleLife: document.getElementById("visualizer-particle-life"),
    particleSpread: document.getElementById("visualizer-particle-spread"),
    rainbowSpeed: document.getElementById("visualizer-rainbow-speed"),
    rainbowSaturation: document.getElementById("visualizer-rainbow-saturation"),
    labelSize: document.getElementById("visualizer-label-size"),
    labelMode: document.getElementById("visualizer-label-mode"),
    noteBorder: document.getElementById("visualizer-note-border"),
    noteBorderColor: document.getElementById("visualizer-note-border-color"),
    velocityOpacity: document.getElementById("visualizer-velocity-opacity"),
    opacityMin: document.getElementById("visualizer-opacity-min"),
    melodyDetect: document.getElementById("visualizer-melody-detect"),
    melodyThreshold: document.getElementById("visualizer-melody-threshold"),
    melodyColor: document.getElementById("visualizer-melody-color")
  };
  const notes = [], particles = [];
  const pedals = new Set();
  let width = 0, height = 0, keyboardTop = 0, keyboardHeight = 0, dpr = 1, lastFrame = 0;
  let sequence = null, sequencePlaying = false, sequenceStartedAt = 0, sequenceElapsedMs = 0, sequenceRate = 1, sequenceLoop = false;
  let sequenceEventIndex = 0, lastProgressAt = 0, sequenceEnded = false;
  let recordedDirectionWasAutoApplied = false, recordedDirectionManualOverride = false;
  let liveDirectionBeforeRecordedPlayback = null;
  const sequenceDown = new Map(), sequenceSustained = new Map();
  const NOTE_HEIGHT = 14;
  const HIT_PADDING = 0;

  function noteName(note) {
    return NOTE_NAMES[note % 12] + (Math.floor(note / 12) - 1);
  }
  function randomHex() {
    return "#" + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0");
  }
  function midiKey(note, channel, source) {
    return String(source || "midi") + ":" + String(Number(channel) || 0) + ":" + String(note);
  }
  function pedalKey(source, channel) {
    return String(source || "midi") + ":" + String(Number(channel) || 0);
  }
  function notePosition(note) {
    let whiteBefore = 0;
    for (let current = FIRST_NOTE; current < note; current++) {
      if (WHITE.has(current % 12)) whiteBefore++;
    }
    const isWhite = WHITE.has(note % 12);
    const step = width / WHITE_COUNT;
    return {
      // piano.js centers each black key on the boundary after its preceding white keys:
      // CSS left = whiteBefore * step, then translateX(-50%). Use that same center here.
      x: (isWhite ? whiteBefore + 0.5 : whiteBefore) * step,
      width: step * (isWhite ? 0.68 : 0.58),
      isWhite
    };
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    const keyboardRect = keyboard.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    width = rect.width;
    height = rect.height;
    keyboardTop = Math.max(0, Math.min(height, keyboardRect.top - rect.top));
    keyboardHeight = Math.max(0, Math.min(height, keyboardRect.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function colorFor(note, velocity, item, now) {
    const theme = options.theme?.value || "default";
    const isWhite = WHITE.has(Number(note) % 12);
    let color;
    if (theme === "solid") color = options.solidColor?.value || "#5ee1ce";
    else if (theme === "random") {
      if (item && !item.randomColor) item.randomColor = randomHex();
      color = item?.randomColor || "#5ee1ce";
    } else if (theme === "keys") color = isWhite
      ? (options.whiteColor?.value || "#f2f4ff")
      : (options.blackColor?.value || "#5ee1ce");
    else if (theme === "octave") color = OCTAVE_COLORS[Math.max(0, Math.floor(Number(note) / 12) - 1) % OCTAVE_COLORS.length];
    else if (theme === "velocity") {
      const v = Math.max(1, Math.min(127, Number(velocity) || 96));
      color = "hsl(" + Math.round(260 - (v / 127) * 205) + " 92% 65%)";
    } else if (theme === "channel") {
      const channelColors = ["#56ccf2", "#ff9f68", "#b39cff", "#79e2a8", "#ff7fc9", "#f6df70"];
      color = channelColors[(Number(item?.channel) || 0) % channelColors.length];
    } else color = COLORS[Number(note) % 12];
    if (options.rainbow?.checked) {
      const cycleSpeed = Number(options.rainbowSpeed?.value) || 1;
      const saturation = Math.max(35, Math.min(100, Number(options.rainbowSaturation?.value) || 95));
      return "hsl(" + ((now * 0.06 * cycleSpeed + Number(note) * 13) % 360) + " " + saturation + "% 68%)";
    }
    return color;
  }
  function updateThemeControls() {
    const theme = options.theme?.value || "default";
    const solid = document.getElementById("visualizer-solid-field");
    const keys = document.getElementById("visualizer-key-colors");
    if (solid) solid.hidden = theme !== "solid";
    if (keys) keys.hidden = theme !== "keys";
  }
  function releaseFadeMs(item, now) {
    const value = options.fade?.value || "until-end";
    if (value === "until-end") return Infinity;
    if (value === "fixed1") return 1000;
    if (value === "fixed3") return 3000;
    const heldMs = Math.max(0, (item.releasedAt || now) - (item.pressedAt || item.bornAt || now));
    return Math.min(30000, 500 + heldMs * Math.max(0, Number(value) || 1));
  }
  function spawnNote(note, source, channel, velocity) {
    note = Number(note);
    if (!Number.isFinite(note) || note < FIRST_NOTE || note > LAST_NOTE) return;
    const direction = options.direction?.value === "down" ? "down" : "up";
    const position = notePosition(note);
    const item = {
      note, source: source || "virtual", channel: Number(channel) || 0,
      // Preserve the MIDI note-on velocity for recording and velocity-based opacity.
      velocity: Math.max(1, Math.min(127, Math.round(Number(velocity) || 96))),
      holdKey: midiKey(note, channel, source),
      x: position.x, width: position.width,
      // Upward live notes should start at the keyboard edge, not below its
      // occluding key layer. Their lower edge remains anchored while held.
      tipY: direction === "down" ? 0 : keyboardTop,
      y: direction === "down" ? -NOTE_HEIGHT : keyboardTop - NOTE_HEIGHT,
      height: NOTE_HEIGHT, speed: 165, direction,
      color: COLORS[note % 12], randomColor: randomHex(),
      hit: false, keyDown: true, held: true, opacity: 1,
      bornAt: performance.now(), pressedAt: performance.now(), heldDurationMs: 0,
      lastAt: 0, hitAt: 0, releasedAt: 0
    };
    notes.push(item);
    if (notes.length > 220) notes.splice(0, notes.length - 220);
  }
  function isPedalDown(source, channel) {
    return pedals.has(pedalKey(source, channel));
  }
  function releaseSequenceSustain(channel) {
    for (const [key, count] of Array.from(sequenceSustained.entries())) {
      if (key.startsWith(String(channel) + ":") && count > 0) {
        sequenceSustained.delete(key);
        const note = Number(key.split(":")[1]);
        if (!hasActiveVisualPitch(note)) window.PianoQuestPiano?.setActive(note, false);
      }
    }
  }
  function releaseNote(event) {
    const detail = event.detail || {};
    const note = Number(detail.note);
    const source = detail.source || "midi";
    const channel = Number(detail.channel) || 0;
    const key = midiKey(note, channel, source);
    const now = performance.now();
    for (let i = notes.length - 1; i >= 0; i--) {
      const item = notes[i];
      if (item.holdKey !== key || !item.keyDown) continue;
      item.keyDown = false;
      item.releasedAt = now;
      item.heldDurationMs = Math.max(0, now - item.pressedAt);
      item.held = false;
      item.sustained = isPedalDown(source, channel);
      // Sustain prolongs audio only; key highlighting follows physical note-down state.
      window.PianoQuestPiano?.setActive(note, hasActiveVisualPitch(note, item));
      break;
    }
  }
  function hasActiveVisualPitch(note, exceptItem = null) {
    // Key highlighting follows physical note-on/off only; sustain extends audio,
    // but never keeps a virtual key lit after the performer releases it.
    return notes.some(item => item !== exceptItem && item.note === note && item.keyDown) ||
      Array.from(sequenceDown.entries()).some(([key, count]) =>
        key.endsWith(":" + note) && count > 0);
  }
  function handlePedal(event) {
    const detail = event.detail || {};
    const source = detail.source || "midi";
    const channel = Number(detail.channel) || 0;
    const pressed = detail.pressed !== undefined ? Boolean(detail.pressed) : Number(detail.value) >= 64;
    const key = pedalKey(source, channel);
    if (pressed) pedals.add(key);
    else {
      pedals.delete(key);
      const releasedPitches = new Set();
      notes.forEach(item => {
        if (item.source === source && item.channel === channel && item.sustained && !item.keyDown) {
          item.sustained = false;
          releasedPitches.add(item.note);
          // releasedAt remains the physical key-release time so fade settings
          // do not restart when the pedal is lifted.
          item.held = false;
        }
      });
      if (source === "midi-file") releaseSequenceSustain(channel);
      releasedPitches.forEach(note => {
        if (!hasActiveVisualPitch(note)) window.PianoQuestPiano?.setActive(note, false);
      });
    }
    updatePedalStatus();
  }
  function updatePedalStatus() {
    if (!options.pedalStatus) return;
    const on = pedals.size > 0;
    const recordModeActive = panel.classList.contains("is-record-mode") &&
      (document.fullscreenElement === panel || panel.classList.contains("is-fullscreen"));
    options.pedalStatus.hidden = !options.showPedalStatus?.checked || recordModeActive;
    options.pedalStatus.textContent = on ? "Sustain pedal: pressed" : "Sustain pedal: released";
    options.pedalStatus.classList.toggle("is-on", on);
  }
  function makeParticles(item) {
    if (!options.particles?.checked) return;
    const pos = notePosition(item.note);
    const count = Math.max(1, Math.min(40, Number(options.particleCount?.value) || 10));
    const spread = Math.max(20, Math.min(320, Number(options.particleSpread?.value) || 130));
    const maxLife = Math.max(0.2, Math.min(2, (Number(options.particleLife?.value) || 700) / 1000));
    const baseSize = Math.max(1, Math.min(8, Number(options.particleSize?.value) || 3));
    for (let i = 0; i < count; i++) {
      particles.push({
        x: pos.x + (Math.random() - 0.5) * Math.max(5, pos.width),
        y: Math.max(0, keyboardTop - 1),
        vx: (Math.random() - 0.5) * spread,
        vy: item.direction === "up" ? 35 + Math.random() * spread * 0.7 : -35 - Math.random() * spread * 0.7,
        life: maxLife * (0.65 + Math.random() * 0.35),
        maxLife,
        color: colorFor(item.note, item.velocity, item, performance.now()),
        radius: baseSize * (0.55 + Math.random() * 0.9)
      });
    }
  }
  function roundedRect(context, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    context.beginPath();
    context.moveTo(x + r, y);
    context.arcTo(x + w, y, x + w, y + h, r);
    context.arcTo(x, y + h, x, y + h, r);
    context.arcTo(x, y, x + w, y, r);
    context.closePath();
  }
  function drawBackground() {
    // Clear each frame; note trails are rendered relative to the note so old
    // frame positions cannot smear behind it and look misaligned.
    ctx.clearRect(0, 0, width, height);
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#11172f");
    gradient.addColorStop(1, "#080d1d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.strokeStyle = "rgba(173, 194, 255, 0.10)";
    ctx.lineWidth = 1;
    for (let beat = 0; beat <= 4; beat++) {
      const y = height * beat / 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    for (let note = 24; note <= LAST_NOTE; note += 12) {
      const x = notePosition(note).x;
      ctx.strokeStyle = "rgba(173, 194, 255, 0.14)";
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    // The note hit line is the top edge of the keyboard, not the canvas bottom.
    ctx.strokeStyle = "rgba(132, 230, 218, 0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, Math.max(0, Math.min(height, keyboardTop)));
    ctx.lineTo(width, Math.max(0, Math.min(height, keyboardTop)));
    ctx.stroke();
    ctx.restore();
  }
  function drawBar(item, y, barHeight, now, alpha = 1) {
    const pos = notePosition(item.note);
    const velocity = Math.max(1, Math.min(127, Number(item.velocity) || 96));
    const baseColor = colorFor(item.note, velocity, item, now);
    const melodyThreshold = Math.max(1, Math.min(127, Number(options.melodyThreshold?.value) || 80));
    const isMelodyNote = Boolean(options.melodyDetect?.checked) && velocity >= melodyThreshold;
    const color = isMelodyNote ? (options.melodyColor?.value || "#ffe17a") : baseColor;
    const velocityPercent = velocity / 127 * 100;
    const minimumOpacity = Math.max(0, Math.min(100, Number(options.opacityMin?.value) || 10));
    const noteOpacity = options.velocityOpacity?.checked
      ? Math.min(100, Math.max(minimumOpacity, velocityPercent + 10)) / 100
      : 1;
    ctx.save();
    ctx.globalAlpha = alpha * noteOpacity;
    if (options.trails?.checked) {
      const trailHeight = Math.min(Number(options.trailLength?.value) || 90, height * 0.85);
      const trailOpacity = Math.max(0, Math.min(1, Number(options.trailOpacity?.value) || 0.45));
      const trailWidth = pos.width * Math.max(0.35, Math.min(2, Number(options.trailWidth?.value) || 1));
      const trailX = pos.x - trailWidth / 2;
      const flowDirection = item.direction || (options.direction?.value === "up" ? "up" : "down");
      // A trail must sit behind the moving note: below for upward flow, above for downward flow.
      const trailY = flowDirection === "up" ? y + barHeight : y - trailHeight;
      const trailStyle = options.trailStyle?.value || "gradient";
      ctx.globalAlpha = alpha * noteOpacity * trailOpacity;
      if (trailStyle === "solid") {
        ctx.fillStyle = color;
        ctx.fillRect(trailX, trailY, trailWidth, trailHeight);
      } else if (trailStyle === "dotted") {
        ctx.fillStyle = color;
        const dash = Math.max(3, Math.min(12, trailWidth * 0.7));
        for (let offset = 0; offset < trailHeight; offset += dash * 1.8) {
          ctx.fillRect(trailX, trailY + offset, trailWidth, Math.min(dash, trailHeight - offset));
        }
      } else {
        const startY = trailY;
        const endY = trailY + trailHeight;
        const trail = ctx.createLinearGradient(0, startY, 0, endY);
        if (flowDirection === "up") {
          trail.addColorStop(0, color);
          trail.addColorStop(1, "rgba(0,0,0,0)");
        } else {
          trail.addColorStop(0, "rgba(0,0,0,0)");
          trail.addColorStop(1, color);
        }
        ctx.fillStyle = trail;
        ctx.fillRect(trailX, trailY, trailWidth, trailHeight);
      }
      ctx.globalAlpha = alpha * noteOpacity;
    }
    if (options.glow?.checked) {
      ctx.shadowColor = options.glowColorMode?.value === "custom" ? (options.glowColor?.value || color) : color;
      ctx.shadowBlur = Math.max(2, Math.min(40, Number(options.glowStrength?.value) || 18));
    }
    ctx.fillStyle = color;
    ctx.fillRect(pos.x - pos.width / 2, y, pos.width, barHeight);
    if (options.noteBorder?.checked) {
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = options.noteBorderColor?.value || "#ffffff";
      ctx.strokeRect(
        pos.x - pos.width / 2 + 0.75,
        y + 0.75,
        Math.max(0, pos.width - 1.5),
        Math.max(0, barHeight - 1.5)
      );
    }
    if (options.labels?.checked && pos.width >= 13) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = themeTextColor(color);
      ctx.font = "600 " + Math.max(8, Math.min(18, Number(options.labelSize?.value) || 10)) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = options.labelMode?.value === "pitch" ? NOTE_NAMES[item.note % 12] : noteName(item.note);
      ctx.fillText(label, pos.x, y + barHeight / 2, Math.max(10, pos.width - 2));
    }
    ctx.restore();
  }
  function themeTextColor(color) {
    return color === "#f2f4ff" || color === "#ffffff" || color === "#fff" ? "#20243b" : "#10152b";
  }
  function drawLiveNote(item, now) {
    const speed = Number(options.speed?.value) || 1;
    const velocity = item.speed * speed;
    const distance = velocity * ((now - (item.lastAt || now)) / 1000);
    const impactY = keyboardTop - HIT_PADDING;
    const fadeValue = options.fade?.value || "until-end";
    item.lastAt = now;

    // Bar length follows the actual held duration; do not cap long notes.
    const heldMs = item.keyDown ? Math.max(0, now - item.pressedAt) : item.heldDurationMs;
    item.height = Math.max(NOTE_HEIGHT, NOTE_HEIGHT + heldMs / 1000 * velocity);

    if (item.direction === "up") {
      // Upward live notes start at the keyboard and extend into the visible
      // stage. While held, the lower edge stays at the keyboard; after release
      // the bar moves upward immediately instead of emerging late from behind it.
      if (item.keyDown) item.tipY = impactY;
      else item.tipY -= distance;
      if (!item.hit) {
        item.hit = true;
        item.hitAt = now;
        makeParticles(item);
      }
      item.y = item.tipY - item.height;
    } else {
      if (!item.hit) {
        item.tipY += distance;
        if (item.tipY >= impactY) {
          item.tipY = impactY;
          item.hit = true;
          item.hitAt = now;
          makeParticles(item);
        }
      }
      // Downward notes approach the keyboard, anchor while held, then pass through it.
      if (item.hit && item.keyDown) item.tipY = impactY;
      else if (item.hit && !item.keyDown) item.tipY += distance;
      item.y = item.tipY - item.height;
    }

    if (!item.keyDown && fadeValue !== "until-end") {
      const duration = releaseFadeMs(item, now);
      const fadeStart = item.releasedAt || now;
      item.opacity = Math.max(0, 1 - (now - fadeStart) / duration);
      if (item.opacity <= 0) return false;
    }

    if (item.direction === "up" && item.tipY < 0) return false;
    if (item.direction === "down" && item.y > height) return false;
    drawBar(item, item.y, item.height, now, item.opacity);
    return true;
  }
  function drawSequenceNotes(sequenceTime, now) {
    if (!sequence || !Array.isArray(sequence.notes)) return;
    const speed = 165 * (Number(options.speed?.value) || 1);
    const direction = options.direction?.value === "down" ? "down" : "up";
    for (const item of sequence.notes) {
      const start = Number(item.startMs) || 0;
      const end = Math.max(start + 30, Number(item.endMs) || start + 100);
      const duration = (end - start) / 1000;
      const barHeight = Math.max(9, duration * speed);
      item.direction = direction;
      // Uploaded and recorded notes get the same one-shot keyboard hit effect as live notes.
      if (!item.hit && sequenceTime >= start) {
        item.hit = true;
        item.hitAt = now;
        makeParticles(item);
      }
      let y;
      if (direction === "down") {
        // At the note's start, its leading edge reaches the keyboard top. It
        // then continues downward behind the keys and is occluded by them.
        const delta = (start - sequenceTime) / 1000;
        y = keyboardTop - delta * speed - barHeight;
      } else {
        // Upward notes emerge from beneath the keys at their start time and
        // keep moving above the keyboard afterward.
        const elapsed = (sequenceTime - start) / 1000;
        y = keyboardTop - elapsed * speed - barHeight;
      }
      // Keep each note visible while any part of it is still in the stage,
      // including the section of canvas behind the keyboard.
      if (y + barHeight < 0 || y > height) continue;
      drawBar(item, y, barHeight, now, 1);
    }
  }
  function drawParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.vy += 220 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      if (options.glow?.checked) { ctx.shadowColor = p.color; ctx.shadowBlur = 8; }
      ctx.beginPath(); ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  function publishTransport(ended = false) {
    window.dispatchEvent(new CustomEvent("pianoquest:midi-playback", {
      detail: {
        loaded: Boolean(sequence),
        playing: sequencePlaying,
        ended: ended || sequenceEnded,
        timeMs: sequenceElapsedMs,
        durationMs: sequence?.durationMs || 0,
        fileName: sequence?.fileName || ""
      }
    }));
  }
  function sequenceKey(channel, note) { return String(Number(channel) || 0) + ":" + String(Number(note)); }
  function incrementMap(map, key) { map.set(key, (map.get(key) || 0) + 1); }
  function decrementMap(map, key) {
    const next = (map.get(key) || 0) - 1;
    if (next > 0) map.set(key, next); else map.delete(key);
  }
  function processSequenceEvent(event) {
    const source = "midi-file";
    if (event.type === "on") {
      const key = sequenceKey(event.channel, event.note);
      incrementMap(sequenceDown, key);
      window.PianoQuestPiano?.setActive(event.note, true);
      window.dispatchEvent(new CustomEvent("pianoquest:note", {
        detail: { note: event.note, velocity: event.velocity, channel: event.channel, source, name: noteName(event.note) }
      }));
    } else if (event.type === "off") {
      const key = sequenceKey(event.channel, event.note);
      decrementMap(sequenceDown, key);
      window.dispatchEvent(new CustomEvent("pianoquest:note-off", {
        detail: { note: event.note, velocity: 0, channel: event.channel, source, name: noteName(event.note) }
      }));
      if (isPedalDown(source, event.channel)) incrementMap(sequenceSustained, key);
      if (!hasActiveVisualPitch(event.note)) window.PianoQuestPiano?.setActive(event.note, false);
    } else if (event.type === "cc") {
      const detail = { controller: event.controller, value: event.value, channel: event.channel, source };
      window.dispatchEvent(new CustomEvent("pianoquest:control-change", { detail }));
    }
  }
  function currentSequenceTime(now = performance.now()) {
    return sequencePlaying ? Math.min(sequence?.durationMs || 0, Math.max(0, (now - sequenceStartedAt) * sequenceRate)) : sequenceElapsedMs;
  }
  function clearSequenceActive() {
    // Send note-offs before releasing the pedal so held notes enter the same
    // release path as ordinary playback. This clears both audio voices and
    // live visual bars when pausing, stopping, seeking, or replacing a file.
    for (const [key, count] of Array.from(sequenceDown.entries())) {
      const [channelText, noteText] = key.split(":");
      const channel = Number(channelText) || 0;
      const note = Number(noteText);
      for (let i = 0; i < count; i++) {
        decrementMap(sequenceDown, key);
        window.dispatchEvent(new CustomEvent("pianoquest:note-off", {
          detail: { note, velocity: 0, channel, source: "midi-file", name: noteName(note) }
        }));
      }
      if (!hasActiveVisualPitch(note)) window.PianoQuestPiano?.setActive(note, false);
    }
    // An uploaded file's pedal must never remain pressed after its transport
    // is paused or stopped; pedal-up flushes the file's deferred note releases.
    for (const pedal of Array.from(pedals)) {
      if (pedal.startsWith("midi-file:")) {
        const channel = Number(pedal.split(":")[1]) || 0;
        window.dispatchEvent(new CustomEvent("pianoquest:control-change", {
          detail: { controller: 64, value: 0, channel, source: "midi-file" }
        }));
        window.dispatchEvent(new CustomEvent("pianoquest:pedal", {
          detail: { controller: 64, value: 0, channel, source: "midi-file", pressed: false }
        }));
      }
    }
    sequenceDown.clear();
    sequenceSustained.clear();
  }
  function advanceSequence(now) {
    if (!sequence) return sequenceElapsedMs;
    if (sequencePlaying) sequenceElapsedMs = currentSequenceTime(now);
    while (sequenceEventIndex < sequence.events.length && sequence.events[sequenceEventIndex].timeMs <= sequenceElapsedMs) {
      processSequenceEvent(sequence.events[sequenceEventIndex]);
      sequenceEventIndex++;
    }
    if (sequencePlaying && sequenceElapsedMs >= sequence.durationMs && sequenceEventIndex >= sequence.events.length) {
      clearSequenceActive();
      if (sequenceLoop && sequence.durationMs > 0) {
        sequenceElapsedMs = 0;
        sequenceEventIndex = 0;
        sequenceStartedAt = now;
        sequenceEnded = false;
        publishTransport(false);
      } else {
        sequencePlaying = false;
        sequenceEnded = true;
        restoreRecordedPlaybackDirection();
        publishTransport(true);
      }
    } else if (now - lastProgressAt > 100) {
      lastProgressAt = now;
      publishTransport(false);
    }
    return sequenceElapsedMs;
  }
  function applyRecordedPlaybackDirection() {
    if (!sequence?.recordedPerformance || recordedDirectionManualOverride || !options.direction) return;
    if (!recordedDirectionWasAutoApplied) {
      liveDirectionBeforeRecordedPlayback = options.direction.value || "up";
      recordedDirectionWasAutoApplied = true;
    }
    options.direction.value = sequence.defaultDirection === "up" ? "up" : "down";
  }
  function restoreRecordedPlaybackDirection() {
    if (!recordedDirectionWasAutoApplied) return;
    if (!recordedDirectionManualOverride && options.direction && liveDirectionBeforeRecordedPlayback) {
      options.direction.value = liveDirectionBeforeRecordedPlayback;
    }
    recordedDirectionWasAutoApplied = false;
    liveDirectionBeforeRecordedPlayback = null;
  }
  function loadSequence(value) {
    stopSequence();
    sequence = value;
    recordedDirectionManualOverride = false;
    recordedDirectionWasAutoApplied = false;
    liveDirectionBeforeRecordedPlayback = null;
    sequenceEnded = false;
    sequenceElapsedMs = 0;
    sequenceEventIndex = 0;
    if (sequence?.notes) sequence.notes.forEach(item => {
      item.randomColor = randomHex();
      item.hit = false;
      item.hitAt = 0;
    });
    publishTransport(false);
  }
  function playSequence() {
    if (!sequence) return false;
    applyRecordedPlaybackDirection();
    if (sequenceElapsedMs >= sequence.durationMs) {
      sequenceEnded = false;
      clearSequenceActive();
      sequenceElapsedMs = 0;
      sequenceEventIndex = 0;
    }
    sequenceStartedAt = performance.now() - sequenceElapsedMs / sequenceRate;
    sequencePlaying = true;
    publishTransport(false);
    return true;
  }
  function pauseSequence() {
    if (sequencePlaying) {
      sequenceElapsedMs = currentSequenceTime();
      sequencePlaying = false;
      clearSequenceActive();
      publishTransport(false);
    }
  }
  function stopSequence() {
    if (sequence) clearSequenceActive();
    sequencePlaying = false;
    sequenceEnded = false;
    sequenceElapsedMs = 0;
    sequenceEventIndex = 0;
    restoreRecordedPlaybackDirection();
    publishTransport(false);
  }
  function seekSequence(timeMs) {
    if (!sequence) return;
    const wasPlaying = sequencePlaying;
    clearSequenceActive();
    sequenceElapsedMs = Math.max(0, Math.min(sequence.durationMs, Number(timeMs) || 0));
    sequenceEventIndex = sequence.events.findIndex(event => event.timeMs >= sequenceElapsedMs);
    if (sequenceEventIndex < 0) sequenceEventIndex = sequence.events.length;
    sequenceEnded = false;
    if (wasPlaying) sequenceStartedAt = performance.now() - sequenceElapsedMs / sequenceRate;
    sequencePlaying = wasPlaying;
    publishTransport(false);
  }
  function setSequenceRate(value) {
    const now = performance.now();
    if (sequencePlaying) sequenceElapsedMs = currentSequenceTime(now);
    sequenceRate = Math.max(0.5, Math.min(1.5, Number(value) || 1));
    if (sequencePlaying) sequenceStartedAt = now - sequenceElapsedMs / sequenceRate;
    publishTransport(false);
  }
  function setSequenceLoop(value) {
    sequenceLoop = Boolean(value);
    publishTransport(false);
  }
  function getSequenceState() {
    return {
      loaded: Boolean(sequence), playing: sequencePlaying,
      timeMs: sequenceElapsedMs, durationMs: sequence?.durationMs || 0,
      ended: sequenceEnded, fileName: sequence?.fileName || "",
      rate: sequenceRate, loop: sequenceLoop
    };
  }

  window.addEventListener("pianoquest:note", event => {
    const detail = event.detail || {};
    if (detail.source === "midi-file") return;
    if (detail.source !== "virtual") window.PianoQuestPiano?.setActive(Number(detail.note), true);
    spawnNote(detail.note, detail.source, detail.channel, detail.velocity);
  });
  window.addEventListener("pianoquest:note-off", releaseNote);
  window.addEventListener("pianoquest:pedal", handlePedal);
  window.addEventListener("pianoquest:control-change", event => {
    const detail = event.detail || {};
    if (Number(detail.controller) === 64) {
      window.dispatchEvent(new CustomEvent("pianoquest:pedal", {
        detail: { ...detail, pressed: Number(detail.value) >= 64 }
      }));
    }
  });
  function isExpandedView() {
    return document.fullscreenElement === panel || panel.classList.contains("is-fullscreen");
  }
  function rememberExpandedModeBeforeFilePicker() {
    if (!isExpandedView()) return;
    panel.dataset.restoreExpandedAfterFilePicker = "true";
    panel.dataset.restoreRecordModeAfterFilePicker = String(panel.classList.contains("is-record-mode"));
  }
  async function restoreExpandedModeAfterFilePicker() {
    if (panel.dataset.restoreExpandedAfterFilePicker !== "true") return;
    const restoreRecordMode = panel.dataset.restoreRecordModeAfterFilePicker === "true";
    delete panel.dataset.restoreExpandedAfterFilePicker;
    delete panel.dataset.restoreRecordModeAfterFilePicker;
    panel.classList.toggle("is-record-mode", restoreRecordMode);
    if (document.fullscreenElement !== panel) {
      // Keep the expanded workspace visible even if fullscreen cannot be re-entered.
      panel.classList.add("is-fullscreen");
      try {
        if (panel.requestFullscreen) {
          await panel.requestFullscreen();
          panel.classList.remove("is-fullscreen");
        }
      } catch (_) {
        // The CSS fullscreen fallback remains active.
      }
    }
    syncFullscreenButtons();
    resize();
  }
  function syncUtilityPanelHeight() {
    if (!utilityPanel) return;
    if (!panel.classList.contains("is-utility-open") || panel.classList.contains("is-record-mode")) {
      panel.style.removeProperty("--utility-height");
      return;
    }
    const height = Math.ceil(utilityPanel.getBoundingClientRect().height);
    if (height > 0) panel.style.setProperty("--utility-height", (height + 8) + "px");
  }
  function syncFullscreenButtons() {
    const fullscreen = isExpandedView();
    const recordMode = fullscreen && panel.classList.contains("is-record-mode");
    if (expandButton) {
      expandButton.textContent = recordMode ? "Full controls" : "Expand";
      expandButton.setAttribute("aria-label", recordMode ? "Return to controls" : "Expand visualizer to fullscreen");
      expandButton.setAttribute("aria-pressed", String(recordMode));
    }
    if (exitFullscreenButton) exitFullscreenButton.hidden = !fullscreen;
    if (!fullscreen) panel.classList.remove("is-record-mode");
    const utilityOpen = !panel.classList.contains("is-record-mode") &&
      panel.classList.contains("is-utility-open");
    if (utilityToggle) {
      utilityToggle.checked = utilityOpen;
      utilityToggle.setAttribute("aria-expanded", String(utilityOpen));
      utilityToggle.setAttribute("aria-label", utilityOpen ? "Hide utility panel" : "Show utility panel");
    }
    if (utilityCloseButton) utilityCloseButton.hidden = !utilityOpen;
    syncUtilityPanelHeight();
    updatePedalStatus();
  }
  async function enterFullscreen(mode = "controls") {
    panel.classList.toggle("is-record-mode", mode === "record");
    panel.classList.toggle("is-utility-open", mode !== "record");
    if (!isExpandedView()) {
      try {
        if (panel.requestFullscreen) {
          await panel.requestFullscreen();
        } else {
          panel.classList.add("is-fullscreen");
        }
      } catch (_) {
        // CSS fullscreen fallback for browsers or contexts that deny the Fullscreen API.
        panel.classList.add("is-fullscreen");
      }
    }
    syncFullscreenButtons();
    resize();
  }
  async function leaveFullscreen() {
    try {
      if (document.fullscreenElement === panel && document.exitFullscreen) {
        await document.exitFullscreen();
      } else {
        panel.classList.remove("is-fullscreen");
      }
    } catch (_) {
      panel.classList.remove("is-fullscreen");
    }
    syncFullscreenButtons();
    resize();
  }
  function openUtilityPanel() {
    panel.classList.remove("is-record-mode");
    panel.classList.add("is-utility-open");
    syncFullscreenButtons();
    resize();
  }
  async function returnToFullControls() {
    await leaveFullscreen();
    panel.classList.remove("is-record-mode");
    panel.classList.add("is-utility-open");
    syncFullscreenButtons();
    resize();
  }
  expandButton?.addEventListener("click", () => {
    if (isExpandedView() && panel.classList.contains("is-record-mode")) returnToFullControls();
    else {
      panel.classList.remove("is-utility-open");
      enterFullscreen("record");
    }
  });
  exitFullscreenButton?.addEventListener("click", returnToFullControls);
  utilityToggle?.addEventListener("change", () => {
    if (panel.classList.contains("is-record-mode")) {
      utilityToggle.checked = false;
      return;
    }
    panel.classList.toggle("is-utility-open", utilityToggle.checked);
    syncFullscreenButtons();
    resize();
  });
  utilityCloseButton?.addEventListener("click", () => {
    panel.classList.remove("is-utility-open");
    syncFullscreenButtons();
    resize();
  });
  // Keep the utility tray compact: expand one visual-effect category at a time.
  document.querySelectorAll(".visualizer-enhancement").forEach(group => {
    group.addEventListener("toggle", () => {
      if (!panel.classList.contains("is-utility-open")) return;
      if (group.open) {
        document.querySelectorAll(".visualizer-enhancement[open]").forEach(other => {
          if (other !== group) other.open = false;
        });
      }
      syncFullscreenButtons();
      resize();
    });
  });
  const queueExpandedModeRestore = () => {
    window.setTimeout(() => { restoreExpandedModeAfterFilePicker(); }, 0);
  };
  midiFileInput?.addEventListener("pointerdown", rememberExpandedModeBeforeFilePicker);
  midiFileInput?.addEventListener("click", rememberExpandedModeBeforeFilePicker);
  midiFileLabel?.addEventListener("pointerdown", rememberExpandedModeBeforeFilePicker);
  midiFileLabel?.addEventListener("click", rememberExpandedModeBeforeFilePicker);
  midiFileInput?.addEventListener("change", queueExpandedModeRestore);
  midiFileInput?.addEventListener("cancel", queueExpandedModeRestore);
  document.addEventListener("fullscreenchange", () => {
    if (document.fullscreenElement === panel) {
      panel.classList.remove("is-fullscreen");
    } else if (panel.dataset.restoreExpandedAfterFilePicker === "true") {
      // Some browsers leave fullscreen when showing the native file chooser.
      // Preserve the workspace layout until the chooser closes.
      panel.classList.add("is-fullscreen");
      panel.classList.toggle("is-record-mode",
        panel.dataset.restoreRecordModeAfterFilePicker === "true");
    } else {
      const wasRecordingFullscreen = panel.classList.contains("is-record-mode");
      panel.classList.remove("is-record-mode", "is-utility-open");
      if (wasRecordingFullscreen) panel.classList.add("is-utility-open");
    }
    syncFullscreenButtons();
    resize();
  });
  // Expand enters fullscreen; F opens or closes the utility drawer.
  window.addEventListener("keydown", event => {
    const target = event.target;
    if (event.key === "Escape" && panel.classList.contains("is-fullscreen") && document.fullscreenElement !== panel) {
      panel.classList.remove("is-fullscreen", "is-record-mode", "is-utility-open");
      syncFullscreenButtons();
      resize();
      return;
    }
    if (event.key.toLowerCase() !== "f" || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (isExpandedView() && panel.classList.contains("is-record-mode")) {
      returnToFullControls();
    } else if (panel.classList.contains("is-utility-open")) {
      panel.classList.remove("is-utility-open");
      syncFullscreenButtons();
      resize();
    } else {
      openUtilityPanel();
    }
  }, true);
  function syncFreePlayViewport() {
    const topbar = document.querySelector(".topbar");
    const height = topbar ? Math.ceil(topbar.getBoundingClientRect().height) : 72;
    document.documentElement.style.setProperty("--pq-topbar-height", height + "px");
  }
  syncFreePlayViewport();
  window.addEventListener("resize", () => {
    syncFreePlayViewport();
    resize();
  });
  if ("ResizeObserver" in window) {
    const topbarObserver = new ResizeObserver(syncFreePlayViewport);
    const topbar = document.querySelector(".topbar");
    if (topbar) topbarObserver.observe(topbar);
    const stageObserver = new ResizeObserver(resize);
    stageObserver.observe(stage);
    stageObserver.observe(keyboard);
    const utilityObserver = new ResizeObserver(() => {
      syncFullscreenButtons();
      resize();
    });
    if (utilityPanel) utilityObserver.observe(utilityPanel);
  }
  options.theme?.addEventListener("change", updateThemeControls);
  document.querySelectorAll(".visualizer-range").forEach(input => {
    const updateReadout = () => {
      const output = input.dataset.output ? document.getElementById(input.dataset.output) : null;
      if (output) output.value = input.value + (input.dataset.suffix || "");
    };
    input.addEventListener("input", updateReadout);
    updateReadout();
  });
  document.querySelectorAll(".visualizer-enhancement input[type=checkbox]").forEach(input => {
    input.addEventListener("change", () => {
      input.closest("details")?.classList.toggle("is-enabled", input.checked);
    });
    input.closest("details")?.classList.toggle("is-enabled", input.checked);
  });
  // Remember visual preferences between visits; failures (private browsing/storage policy) are harmless.
  const preferenceKey = "pianoquest_visualizer_preferences_v1";
  const defaultsMigrationKey = "pianoquest_visualizer_defaults_v2";
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
    // One-time migration: prior code accidentally saved the wrong defaults.
    // Save the migration itself so user-selected Down/Fixed 1 second remain
    // available after the user chooses them again.
    if (!localStorage.getItem(defaultsMigrationKey)) {
      let migrated = false;
      if (saved["visualizer-direction"] === "down") {
        saved["visualizer-direction"] = "up";
        migrated = true;
      }
      if (saved["visualizer-fade"] === "fixed1") {
        saved["visualizer-fade"] = "until-end";
        migrated = true;
      }
      if (migrated) localStorage.setItem(preferenceKey, JSON.stringify(saved));
      localStorage.setItem(defaultsMigrationKey, "1");
    }
    document.querySelectorAll(".visualizer-options input, .visualizer-options select").forEach(input => {
      if (!(input.id in saved)) return;
      if (input.type === "checkbox") input.checked = Boolean(saved[input.id]);
      else input.value = String(saved[input.id]);
    });
  } catch (_) {}
  options.direction?.addEventListener("change", () => {
    if (sequence?.recordedPerformance) recordedDirectionManualOverride = true;
  });
  document.querySelectorAll(".visualizer-options input, .visualizer-options select").forEach(input => {
    const savePreferences = () => {
      try {
        const saved = {};
        document.querySelectorAll(".visualizer-options input, .visualizer-options select").forEach(control => {
          saved[control.id] = control.type === "checkbox" ? control.checked : control.value;
        });
        localStorage.setItem(preferenceKey, JSON.stringify(saved));
      } catch (_) {}
      updateThemeControls();
      input.closest("details")?.classList.toggle("is-enabled", input.checked);
    };
    input.addEventListener("change", savePreferences);
  });
  updateThemeControls();
  syncFullscreenButtons();
  resize();
  window.requestAnimationFrame(function frame(now) {
    if (!width || !height) resize();
    const dt = Math.min(0.05, Math.max(0, (now - (lastFrame || now)) / 1000));
    lastFrame = now;
    const timeMs = advanceSequence(now);
    drawBackground();
    drawSequenceNotes(timeMs, now);
    for (let i = notes.length - 1; i >= 0; i--) {
      if (!drawLiveNote(notes[i], now)) notes.splice(i, 1);
    }
    if (options.particles?.checked) drawParticles(dt);
    window.requestAnimationFrame(frame);
  });
  window.PianoQuestVisualizer = {
    loadSequence, playSequence, pauseSequence, stopSequence, getSequenceState, seekSequence, setSequenceRate, setSequenceLoop,
    get sequence() { return sequence; }
  };
})();