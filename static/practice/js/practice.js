(() => {
  const root = document.getElementById("practice-app");
  if (!root) return;
  const mode = root.dataset.mode, $ = id => document.getElementById(id);
  const notePool = [60, 62, 64, 65, 67, 69, 71, 72];
  const RHYTHM_BPM = 80, RHYTHM_BEATS = 4, RHYTHM_TOLERANCE_MS = 210;
  let started = false, finished = false, index = 0, correct = 0, streak = 0, bestStreak = 0;
  let target = 60, questions = [], startAt = 0, expectedChoice = "", activePair = null, pairTimer = null;
  let rhythmTimers = [], rhythmRound = null, metronomeContext = null;
  const prompt = $("practice-prompt"), instruction = $("practice-instruction"), staff = $("practice-staff");
  const choices = $("practice-choices"), feedback = $("practice-feedback"), start = $("practice-start");

  function say(text, type = "") {
    feedback.textContent = text;
    feedback.className = "feedback" + (type ? " " + type : "");
  }
  function shuffle(a) {
    const b = a.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  }
  function csrfToken() {
    const c = document.cookie.split(";").map(s => s.trim()).find(s => s.startsWith("csrftoken="));
    return c ? decodeURIComponent(c.slice(10)) : "";
  }
  function noteName(n) { return window.PianoQuestPiano?.noteName(n) || String(n); }
  function buildButton(label, cb) {
    const b = document.createElement("button");
    b.className = "choice-button"; b.type = "button"; b.textContent = label;
    b.addEventListener("click", cb); choices.appendChild(b); return b;
  }
  function renderStats() {
    $("practice-question").textContent = Math.min(index + 1, questions.length) + " / " + questions.length;
    $("practice-correct").textContent = correct;
    $("practice-streak").textContent = bestStreak;
  }
  function playPair(a, b) {
    if (!window.PianoQuestAudio) {
      say("Audio is unavailable in this browser. You can still continue the exercise.");
      return;
    }
    if (pairTimer) window.clearTimeout(pairTimer);
    choices.querySelectorAll("button").forEach(button => button.disabled = true);
    const gap = Number($("ear-gap")?.value ?? 1);
    const playback = window.PianoQuestAudio.playPair(a, b, { duration: 1, gap, volume: .70 });
    pairTimer = window.setTimeout(() => {
      if (started && !finished && mode === "ear-training") {
        choices.querySelectorAll("button").forEach(button => button.disabled = false);
      }
    }, playback.durationMs + 50);
  }

  function clearRhythmTimers() {
    rhythmTimers.forEach(timer => window.clearTimeout(timer));
    rhythmTimers = [];
    rhythmRound = null;
  }
  function scheduleRhythm(callback, delay) {
    const timer = window.setTimeout(() => {
      rhythmTimers = rhythmTimers.filter(item => item !== timer);
      callback();
    }, Math.max(0, delay));
    rhythmTimers.push(timer);
    return timer;
  }
  function metronomeClick(accent = false) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      metronomeContext = metronomeContext || new Ctx();
      if (metronomeContext.state === "suspended") metronomeContext.resume();
      const now = metronomeContext.currentTime;
      const oscillator = metronomeContext.createOscillator();
      const gain = metronomeContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = accent ? 1100 : 820;
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(accent ? .14 : .09, now + .006);
      gain.gain.exponentialRampToValueAtTime(.0001, now + .085);
      oscillator.connect(gain); gain.connect(metronomeContext.destination);
      oscillator.start(now); oscillator.stop(now + .09);
    } catch (error) {
      console.warn("Metronome audio unavailable:", error);
    }
  }
  function updateRhythmBeats() {
    const items = Array.from($("rhythm-beats").children);
    items.forEach((item, i) => {
      const beat = rhythmRound?.beats?.[i];
      item.classList.toggle("current", Boolean(rhythmRound && rhythmRound.currentBeat === i));
      item.classList.toggle("hit", Boolean(beat?.hit));
      item.classList.toggle("missed", Boolean(beat?.processed && !beat.hit));
    });
    $("tap-count").textContent = (rhythmRound?.hits || 0) + " of " + RHYTHM_BEATS + " beats on time";
  }
  function startRhythmRound() {
    clearRhythmTimers();
    const beatMs = 60000 / RHYTHM_BPM;
    const countInStart = performance.now();
    const roundStart = countInStart + RHYTHM_BEATS * beatMs;
    rhythmRound = {
      phase: "count-in", beatMs, tolerance: RHYTHM_TOLERANCE_MS,
      hits: 0, currentBeat: -1, startAt: roundStart, beats: []
    };
    Array.from($("rhythm-beats").children).forEach(item => item.classList.remove("current", "hit", "missed"));
    $("tap-count").textContent = "Get ready";
    $("rhythm-status").textContent = "Count-in · " + RHYTHM_BPM + " BPM";
    say("Listen to the count-in, then tap or play a note on each beat.");
    for (let i = 0; i < RHYTHM_BEATS; i++) {
      scheduleRhythm(() => {
        if (!started || finished || !rhythmRound) return;
        $("rhythm-status").textContent = "Count-in: " + (RHYTHM_BEATS - i);
        metronomeClick(i === 0);
      }, i * beatMs);
    }
    scheduleRhythm(() => {
      if (!started || finished || !rhythmRound) return;
      rhythmRound.phase = "playing";
      rhythmRound.beats = Array.from({ length: RHYTHM_BEATS }, (_, i) => ({
        time: roundStart + i * beatMs, hit: false, processed: false
      }));
      $("rhythm-status").textContent = "Follow the pulse · " + RHYTHM_BPM + " BPM";
      say("Hit each pulse within about a fifth of a second. Use the Tap button, virtual piano, or MIDI keyboard.");
      updateRhythmBeats();
      rhythmRound.beats.forEach((beat, i) => {
        scheduleRhythm(() => {
          if (!started || finished || !rhythmRound || rhythmRound.phase !== "playing") return;
          rhythmRound.currentBeat = i;
          $("rhythm-status").textContent = "Beat " + (i + 1) + " of " + RHYTHM_BEATS;
          metronomeClick(i === 0);
          updateRhythmBeats();
        }, beat.time - performance.now());
        scheduleRhythm(() => {
          if (!rhythmRound || rhythmRound.phase !== "playing") return;
          beat.processed = true;
          updateRhythmBeats();
        }, beat.time + RHYTHM_TOLERANCE_MS - performance.now());
      });
      const lastBeat = rhythmRound.beats[RHYTHM_BEATS - 1];
      scheduleRhythm(finishRhythmRound,
        lastBeat.time + RHYTHM_TOLERANCE_MS + 90 - performance.now());
    }, roundStart - performance.now());
  }
  function registerRhythmHit(source) {
    if (!started || finished || mode !== "rhythm" || !rhythmRound) return;
    if (rhythmRound.phase !== "playing") {
      $("rhythm-status").textContent = "Wait for the count-in to finish";
      return;
    }
    const now = performance.now();
    let nearest = null, nearestIndex = -1, delta = Infinity;
    rhythmRound.beats.forEach((beat, i) => {
      if (beat.hit || beat.processed) return;
      const distance = Math.abs(now - beat.time);
      if (distance < delta) { nearest = beat; nearestIndex = i; delta = distance; }
    });
    if (!nearest || delta > rhythmRound.tolerance) {
      say("That note landed between beats. Aim for the next metronome pulse.", "error");
      return;
    }
    nearest.hit = true; nearest.processed = true;
    rhythmRound.hits += 1;
    rhythmRound.currentBeat = nearestIndex;
    $("rhythm-status").textContent = "On beat · " + rhythmRound.hits + " of " + RHYTHM_BEATS;
    updateRhythmBeats();
  }
  function finishRhythmRound() {
    if (!rhythmRound || rhythmRound.phase !== "playing") return;
    const hits = rhythmRound.hits;
    clearRhythmTimers();
    const passed = hits >= 3;
    const detail = "You hit " + hits + " of " + RHYTHM_BEATS + " beats on time. " +
      (passed ? "Good timing." : "Aim for at least 3 beats on the pulse.");
    answer(passed, detail);
  }

  function setupQuestion() {
    clearRhythmTimers();
    if (index >= questions.length) { finish(); return; }
    if (pairTimer) window.clearTimeout(pairTimer);
    window.PianoQuestAudio?.stop();
    choices.replaceChildren(); staff.replaceChildren(); activePair = null; renderStats();
    $("rhythm-controls").hidden = mode !== "rhythm";
    $("ear-controls").hidden = mode !== "ear-training";
    $("free-play-area").hidden = true;
    const q = questions[index];
    if (mode === "note-reading") {
      target = q; prompt.textContent = "Play the note on the staff";
      instruction.textContent = "Look at the note's position, then play it.";
      staff.hidden = false; window.PianoQuestNotation?.renderNote(target);
      say("Play the note shown beside the keyboard.");
    } else if (mode === "keyboard") {
      target = q; prompt.textContent = "Find " + noteName(target);
      instruction.textContent = "Play the named key on the virtual piano or your MIDI keyboard.";
      staff.hidden = true; say("Find " + noteName(target) + " on the keyboard beside you.");
    } else if (mode === "scales-chords") {
      target = q; prompt.textContent = "Play " + noteName(target);
      instruction.textContent = "Work through the C major scale one note at a time.";
      staff.hidden = false; window.PianoQuestNotation?.renderNote(target);
      say("Play the next scale note.");
    } else if (mode === "ear-training") {
      staff.hidden = true;
      const a = 60 + Math.floor(Math.random() * 12), up = Math.random() > .5;
      const b = up ? Math.min(a + 5, 72) : Math.max(a - 5, 48);
      activePair = [a, b]; expectedChoice = b > a ? "higher" : "lower";
      prompt.textContent = "Is the second note higher or lower?";
      instruction.textContent = "Each note plays for one second. Choose how much silence you want before the second tone.";
      buildButton("Higher", () => answer(expectedChoice === "higher"));
      buildButton("Lower", () => answer(expectedChoice === "lower"));
      $("play-interval").onclick = () => playPair(...activePair);
      playPair(a, b);
      say("Listen to both notes, then choose higher or lower.");
    } else if (mode === "rhythm") {
      staff.hidden = true; prompt.textContent = "Follow the beat";
      instruction.textContent = "Keep time with the 80 BPM metronome. Four target beats per round.";
      startRhythmRound();
    }
  }

  function answer(isCorrect, detail = "") {
    if (!started || finished) return;
    if (isCorrect) {
      correct++; streak++; bestStreak = Math.max(streak, bestStreak);
      say(detail || "Correct! Keep going.", "success");
    } else {
      streak = 0;
      say(detail || "Not quite. Keep practicing.", "error");
    }
    index++; renderStats();
    if (mode === "ear-training") $("ear-controls").hidden = true;
    if (mode === "rhythm") $("rhythm-controls").hidden = true;
    if (index >= questions.length) { finish(); return; }
    window.setTimeout(setupQuestion, 850);
  }

  function finish() {
    if (finished) return;
    finished = true; started = false; clearRhythmTimers();
    if (pairTimer) window.clearTimeout(pairTimer);
    window.PianoQuestAudio?.stop();
    const duration = Math.round((Date.now() - startAt) / 1000);
    const score = questions.length ? Math.round(correct / questions.length * 100) : 0;
    $("practice-complete").hidden = false;
    root.querySelector(".lesson-question").hidden = true;
    root.querySelector(".keyboard-wrap").hidden = true;
    root.querySelector(".connection-row").hidden = true;
    $("midi-message").hidden = true;
    start.hidden = true;
    $("practice-summary").textContent = "You answered " + correct + " of " + questions.length +
      " challenges correctly (" + score + "%). Best streak: " + bestStreak + ".";
    if (document.body.dataset.authenticated === "true") {
      fetch("/progress/api/practice/", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken() },
        body: JSON.stringify({ mode, duration_seconds: duration, correct_count: correct, total_questions: questions.length })
      }).catch(() => {});
    } else window.PianoQuestGuest?.savePractice(mode, score, duration);
  }

  function begin() {
    clearRhythmTimers();
    finished = false; started = true; index = 0; correct = 0; streak = 0; bestStreak = 0;
    startAt = Date.now(); activePair = null;
    if (pairTimer) window.clearTimeout(pairTimer);
    window.PianoQuestAudio?.stop();
    $("practice-complete").hidden = true;
    root.querySelector(".lesson-question").hidden = false;
    root.querySelector(".keyboard-wrap").hidden = false;
    root.querySelector(".connection-row").hidden = false;
    $("midi-message").hidden = false;
    $("practice-stats").hidden = mode === "free-play";
    $("rhythm-controls").hidden = mode !== "rhythm";
    $("ear-controls").hidden = mode !== "ear-training";
    $("free-play-area").hidden = mode !== "free-play";
    start.hidden = true;
    questions = mode === "scales-chords" ? [60, 62, 64, 65, 67, 69, 71, 72] :
      mode === "rhythm" ? [1, 2, 3, 4, 5] : shuffle(notePool).slice(0, 5);
    if (mode === "free-play") {
      questions = [];
      prompt.textContent = "Make some music";
      instruction.textContent = "Play freely on the full 88-key piano, or connect a MIDI keyboard.";
      choices.replaceChildren(); staff.hidden = true;
      $("free-play-area").hidden = false;
      $("free-play-area").innerHTML = "<p class=\"muted\">Free Play is open. Click any piano key or connect a MIDI keyboard.</p>";
      say("Free Play is active. Change mode whenever you are done.");
      return;
    }
    start.hidden = true;
    setupQuestion();
  }

  $("tap-beat").addEventListener("click", () => registerRhythmHit("button"));
  $("ear-gap")?.addEventListener("change", () => {
    if (started && !finished && mode === "ear-training" && activePair) playPair(...activePair);
  });
  start.addEventListener("click", () => { if (!started && !finished) begin(); });
  $("practice-again").addEventListener("click", begin);
  window.addEventListener("pianoquest:note", event => {
    if (!started || finished) return;
    if (mode === "rhythm") {
      registerRhythmHit(event.detail?.source || "piano");
      return;
    }
    if (index >= questions.length) return;
    if (mode === "note-reading" || mode === "keyboard" || mode === "scales-chords") {
      answer(Number(event.detail?.note) === Number(target));
    }
  });

  if (mode === "free-play") {
    begin();
  } else {
    $("practice-stats").hidden = false;
    prompt.textContent = mode === "rhythm" ? "Follow the beat" : prompt.textContent;
    instruction.textContent = "Press Start practice when you're ready.";
  }
})();
