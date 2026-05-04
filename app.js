(function () {
  "use strict";

  const WORDS = Object.freeze(
    (window.COMMON_WORDS || [])
      .map((word) => word.toLowerCase())
      .filter((word) => /^[a-z]{3,8}$/.test(word))
  );

  const els = {
    wheel: document.getElementById("wheel"),
    currentWord: document.getElementById("currentWord"),
    message: document.getElementById("message"),
    answers: document.getElementById("answers"),
    timer: document.getElementById("timer"),
    foundCount: document.getElementById("foundCount"),
    puzzlesDone: document.getElementById("puzzlesDone"),
    bestTime: document.getElementById("bestTime"),
    hintBtn: document.getElementById("hintBtn"),
    shuffleBtn: document.getElementById("shuffleBtn"),
    newPuzzleBtn: document.getElementById("newPuzzleBtn"),
    clearBtn: document.getElementById("clearBtn"),
    submitBtn: document.getElementById("submitBtn"),
    giveUpBtn: document.getElementById("giveUpBtn")
  };

  const STORAGE_KEY = "wordWheelUnlimitedStats";
  const PUZZLE_CONFIG = Object.freeze({
    minSolutions: 8,
    maxSolutions: 15,
    targetSolutions: 12
  });

  const LETTER_QUALITY = Object.freeze({
    4: { minGroups: 2, maxThreeShare: 0.72 },
    5: { minGroups: 2, maxThreeShare: 0.66 },
    6: { minGroups: 3, maxThreeShare: 0.62 },
    7: { minGroups: 3, maxThreeShare: 0.58 },
    8: { minGroups: 3, maxThreeShare: 0.55 }
  });

  const state = {
    puzzle: null,
    found: new Set(),
    hints: new Set(),
    selected: [],
    startedAt: 0,
    timerId: 0,
    revealed: false,
    stats: loadStats()
  };

  const WORD_DETAILS = WORDS.map((word, rank) => makeWordDetails(word, rank));
  const SEED_CANDIDATES = makeSeedCandidates();

  function loadStats() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
      return {
        puzzlesDone: Number(parsed?.puzzlesDone) || 0,
        wordsFound: Number(parsed?.wordsFound) || 0,
        hintsUsed: Number(parsed?.hintsUsed) || 0,
        bestTimeSeconds: Number(parsed?.bestTimeSeconds) || 0,
        totalTimeSeconds: Number(parsed?.totalTimeSeconds) || 0
      };
    } catch {
      return {
        puzzlesDone: 0,
        wordsFound: 0,
        hintsUsed: 0,
        bestTimeSeconds: 0,
        totalTimeSeconds: 0
      };
    }
  }

  function saveStats() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.stats));
  }

  function makeWordDetails(word, rank) {
    const counts = new Uint8Array(26);
    let mask = 0;
    for (const letter of word) {
      const index = letter.charCodeAt(0) - 97;
      counts[index] += 1;
      mask |= 1 << index;
    }
    return { word, rank, length: word.length, counts, mask };
  }

  function makeSeedCandidates() {
    const seen = new Set();
    const candidates = [];
    for (const detail of WORD_DETAILS) {
      if (detail.length < 4 || detail.length > 8) continue;
      const signature = detail.word.split("").sort().join("");
      if (seen.has(signature)) continue;
      seen.add(signature);
      candidates.push({
        seed: detail.word,
        letters: detail.word.split(""),
        length: detail.length,
        counts: detail.counts,
        mask: detail.mask
      });
    }
    return candidates;
  }

  function canFormDetails(wordDetail, candidate) {
    if ((wordDetail.mask & ~candidate.mask) !== 0) return false;
    for (let index = 0; index < 26; index += 1) {
      if (wordDetail.counts[index] > candidate.counts[index]) return false;
    }
    return true;
  }

  function shuffle(items) {
    const copy = [...items];
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
    }
    return copy;
  }

  function pickLength() {
    const lengths = [4, 5, 6, 7, 8];
    const weights = [1, 2, 4, 5, 4];
    const roll = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
    let running = 0;
    for (let index = 0; index < lengths.length; index += 1) {
      running += weights[index];
      if (roll <= running) return lengths[index];
    }
    return 7;
  }

  function generatePuzzle() {
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let attempt = 0; attempt < 1600; attempt += 1) {
      const length = pickLength();
      const sameLength = SEED_CANDIDATES.filter((candidate) => candidate.length === length);
      const candidate = sameLength[Math.floor(Math.random() * sameLength.length)];
      if (!candidate) continue;

      const evaluation = evaluateCandidate(candidate);
      if (evaluation.score < bestScore) {
        bestScore = evaluation.score;
        best = {
          letters: shuffle(candidate.letters),
          solutions: evaluation.solutions,
          layout: evaluation.layout,
          seed: candidate.seed,
          score: evaluation.score
        };
      }

      if (evaluation.accepted && evaluation.score <= 8) {
        return {
          letters: shuffle(candidate.letters),
          solutions: evaluation.solutions,
          layout: evaluation.layout,
          seed: candidate.seed,
          score: evaluation.score
        };
      }
    }

    if (best) return best;
    throw new Error("Could not generate a puzzle with enough words.");
  }

  function evaluateCandidate(candidate) {
    const quality = LETTER_QUALITY[candidate.length];
    const solutionDetails = WORD_DETAILS.filter(
      (detail) => detail.length <= candidate.length && canFormDetails(detail, candidate)
    );
    const solutions = solutionDetails
      .map((detail) => detail.word)
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    const total = solutions.length;
    const lengthCounts = new Map();
    let rankTotal = 0;
    for (const detail of solutionDetails) {
      lengthCounts.set(detail.length, (lengthCounts.get(detail.length) || 0) + 1);
      rankTotal += detail.rank;
    }

    const fullLengthCount = lengthCounts.get(candidate.length) || 0;
    const threeLetterShare = total ? (lengthCounts.get(3) || 0) / total : 1;
    const averageRank = total ? rankTotal / total / WORDS.length : 1;
    const vowelCount = candidate.letters.filter((letter) => "aeiou".includes(letter)).length;
    const vowelPenalty = vowelCount === 0 || vowelCount > Math.ceil(candidate.length * 0.65) ? 12 : 0;
    const groupPenalty = Math.max(0, quality.minGroups - lengthCounts.size) * 12;
    const shortWordPenalty = Math.max(0, threeLetterShare - quality.maxThreeShare) * 34;
    const fullLengthPenalty = fullLengthCount ? 0 : 28;

    let layout = null;
    let layoutPenalty = 60;
    if (total >= PUZZLE_CONFIG.minSolutions && total <= PUZZLE_CONFIG.maxSolutions) {
      layout = buildWordGrid(solutions);
      const placedShare = layout.placements.length / total;
      layoutPenalty =
        (1 - placedShare) * 120 +
        Math.max(0, total * 0.55 - layout.overlaps) * 2.6 +
        layout.area * 0.03;
    }

    const score =
      Math.abs(total - PUZZLE_CONFIG.targetSolutions) * 1.8 +
      Math.max(0, PUZZLE_CONFIG.minSolutions - total) * 45 +
      Math.max(0, total - PUZZLE_CONFIG.maxSolutions) * 6 +
      groupPenalty +
      shortWordPenalty +
      fullLengthPenalty +
      vowelPenalty +
      averageRank * 4 +
      layoutPenalty;

    return {
      accepted:
        total >= PUZZLE_CONFIG.minSolutions &&
        total <= PUZZLE_CONFIG.maxSolutions &&
        lengthCounts.size >= quality.minGroups &&
        fullLengthCount > 0 &&
        layout &&
        layout.placements.length === total,
      score,
      solutions,
      layout
    };
  }

  function buildWordGrid(words) {
    let best = null;
    const baseOrder = [...words].sort((a, b) => b.length - a.length || a.localeCompare(b));

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const order = [baseOrder[0], ...shuffle(baseOrder.slice(1))].sort((a, b) => {
        if (a === baseOrder[0]) return -1;
        if (b === baseOrder[0]) return 1;
        return b.length - a.length || 0;
      });
      const layout = createEmptyLayout();
      placeFirstWord(layout, order[0], attempt % 2 === 0 ? "V" : "H");

      for (const word of order.slice(1)) {
        const placement = findBestPlacement(layout, word);
        if (placement) placeWord(layout, word, placement.x, placement.y, placement.dir);
      }

      finishLayout(layout);
      if (!best || compareLayouts(layout, best) > 0) best = layout;
      if (layout.placements.length === words.length && layout.overlaps >= words.length * 0.7) break;
    }

    return best;
  }

  function createEmptyLayout() {
    return {
      cells: new Map(),
      placements: [],
      placementsByWord: new Map(),
      overlaps: 0,
      bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
      area: 0
    };
  }

  function placeFirstWord(layout, word, dir) {
    const x = dir === "H" ? -Math.floor(word.length / 2) : 0;
    const y = dir === "V" ? -Math.floor(word.length / 2) : 0;
    placeWord(layout, word, x, y, dir);
  }

  function findBestPlacement(layout, word) {
    let best = null;
    for (const [key, cell] of layout.cells) {
      const [cellX, cellY] = key.split(",").map(Number);
      for (let index = 0; index < word.length; index += 1) {
        if (word[index] !== cell.letter) continue;
        for (const dir of ["H", "V"]) {
          const delta = directionDelta(dir);
          const x = cellX - index * delta.dx;
          const y = cellY - index * delta.dy;
          const result = validatePlacement(layout, word, x, y, dir);
          if (!result.valid) continue;
          const bounds = boundsWithWord(layout.bounds, word, x, y, dir);
          const width = bounds.maxX - bounds.minX + 1;
          const height = bounds.maxY - bounds.minY + 1;
          const area = width * height;
          const distance = Math.abs(x) + Math.abs(y);
          const score = result.overlaps * 34 - area * 0.32 - distance * 0.05;
          if (!best || score > best.score) {
            best = { x, y, dir, score };
          }
        }
      }
    }
    return best;
  }

  function validatePlacement(layout, word, x, y, dir) {
    const delta = directionDelta(dir);
    let overlaps = 0;
    const before = layout.cells.get(`${x - delta.dx},${y - delta.dy}`);
    const after = layout.cells.get(`${x + word.length * delta.dx},${y + word.length * delta.dy}`);
    if (before || after) return { valid: false, overlaps: 0 };

    for (let index = 0; index < word.length; index += 1) {
      const key = `${x + index * delta.dx},${y + index * delta.dy}`;
      const cell = layout.cells.get(key);
      if (!cell) continue;
      if (cell.letter !== word[index] || cell.dirs.has(dir)) {
        return { valid: false, overlaps: 0 };
      }
      overlaps += 1;
    }
    return { valid: overlaps > 0, overlaps };
  }

  function placeWord(layout, word, x, y, dir) {
    const delta = directionDelta(dir);
    const keys = [];
    for (let index = 0; index < word.length; index += 1) {
      const cellX = x + index * delta.dx;
      const cellY = y + index * delta.dy;
      const key = `${cellX},${cellY}`;
      let cell = layout.cells.get(key);
      if (!cell) {
        cell = { letter: word[index], words: new Set(), dirs: new Set(), x: cellX, y: cellY };
        layout.cells.set(key, cell);
      } else {
        layout.overlaps += 1;
      }
      cell.words.add(word);
      cell.dirs.add(dir);
      keys.push(key);
    }
    const placement = { word, x, y, dir, keys };
    layout.placements.push(placement);
    layout.placementsByWord.set(word, placement);
  }

  function directionDelta(dir) {
    return dir === "H" ? { dx: 1, dy: 0 } : { dx: 0, dy: 1 };
  }

  function boundsWithWord(bounds, word, x, y, dir) {
    const delta = directionDelta(dir);
    return {
      minX: Math.min(bounds.minX, x),
      minY: Math.min(bounds.minY, y),
      maxX: Math.max(bounds.maxX, x + (word.length - 1) * delta.dx),
      maxY: Math.max(bounds.maxY, y + (word.length - 1) * delta.dy)
    };
  }

  function finishLayout(layout) {
    const coords = [...layout.cells.values()];
    layout.bounds = {
      minX: Math.min(...coords.map((cell) => cell.x)),
      minY: Math.min(...coords.map((cell) => cell.y)),
      maxX: Math.max(...coords.map((cell) => cell.x)),
      maxY: Math.max(...coords.map((cell) => cell.y))
    };
    layout.area =
      (layout.bounds.maxX - layout.bounds.minX + 1) *
      (layout.bounds.maxY - layout.bounds.minY + 1);
  }

  function compareLayouts(a, b) {
    if (a.placements.length !== b.placements.length) return a.placements.length - b.placements.length;
    if (a.overlaps !== b.overlaps) return a.overlaps - b.overlaps;
    return b.area - a.area;
  }

  function startPuzzle() {
    state.puzzle = generatePuzzle();
    state.found = new Set();
    state.hints = new Set();
    state.selected = [];
    state.startedAt = Date.now();
    state.revealed = false;
    clearInterval(state.timerId);
    state.timerId = window.setInterval(updateTimer, 500);
    renderWheel();
    renderAnswers();
    updateStatsUI();
    updateTimer();
    setMessage("Tap letters, then press Enter");
  }

  function renderWheel() {
    els.wheel.querySelectorAll(".letter-tile").forEach((tile) => tile.remove());
    state.puzzle.letters.forEach((letter, index) => {
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = "letter-tile";
      tile.textContent = letter.toUpperCase();
      tile.dataset.index = String(index);
      tile.dataset.letter = letter;
      tile.setAttribute("aria-pressed", "false");
      positionTile(tile, index, state.puzzle.letters.length);
      els.wheel.appendChild(tile);
    });
  }

  function positionTile(tile, index, count) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / count;
    const radius = 39;
    const x = 50 + Math.cos(angle) * radius;
    const y = 50 + Math.sin(angle) * radius;
    tile.style.left = `${x}%`;
    tile.style.top = `${y}%`;
  }

  function renderAnswers() {
    els.answers.innerHTML = "";
    const layout = state.puzzle.layout;
    const bounds = layout.bounds;
    const columns = bounds.maxX - bounds.minX + 1;
    const rows = bounds.maxY - bounds.minY + 1;
    els.answers.style.setProperty("--grid-cols", String(columns));
    els.answers.style.setProperty("--grid-rows", String(rows));
    const fragment = document.createDocumentFragment();

    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        const key = `${x},${y}`;
        const cell = layout.cells.get(key);
        const slot = document.createElement("span");
        slot.className = "grid-cell";
        if (cell) {
          const words = [...cell.words];
          const foundByCrossing = words.some((word) => state.found.has(word));
          const hinted = state.hints.has(key);
          const revealed = state.revealed || foundByCrossing || hinted;
          slot.classList.add("word-cell");
          slot.dataset.key = key;
          slot.dataset.words = words.join(",");
          if (revealed) slot.textContent = cell.letter.toUpperCase();
          if (foundByCrossing || state.revealed) slot.classList.add("found");
          if (hinted && !foundByCrossing && !state.revealed) slot.classList.add("hinted");
        }
        fragment.appendChild(slot);
      }
    }
    els.answers.appendChild(fragment);
    els.foundCount.textContent = `${state.found.size}/${state.puzzle.solutions.length}`;
  }

  function setMessage(text, tone = "") {
    els.message.textContent = text;
    els.message.className = `message ${tone}`.trim();
  }

  function updateStatsUI() {
    els.puzzlesDone.textContent = String(state.stats.puzzlesDone);
    els.bestTime.textContent = state.stats.bestTimeSeconds
      ? formatTime(state.stats.bestTimeSeconds)
      : "--:--";
  }

  function updateTimer() {
    els.timer.textContent = formatTime(elapsedSeconds());
  }

  function elapsedSeconds() {
    return Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
  }

  function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
  }

  function addTile(tile) {
    if (!tile || state.selected.includes(tile)) return;
    state.selected.push(tile);
    tile.classList.add("selected");
    tile.setAttribute("aria-pressed", "true");
    els.currentWord.textContent = selectedWord().toUpperCase();
  }

  function selectedWord() {
    return state.selected.map((tile) => tile.dataset.letter).join("");
  }

  function clearSelection() {
    state.selected.forEach((tile) => {
      tile.classList.remove("selected", "invalid");
      tile.setAttribute("aria-pressed", "false");
    });
    state.selected = [];
    els.currentWord.textContent = "";
  }

  function submitSelection() {
    const word = selectedWord();
    if (!word) return;
    if (word.length < 3) {
      setMessage("Words need at least 3 letters", "bad");
      markInvalid();
      return;
    }

    if (state.puzzle.solutions.includes(word) && !state.found.has(word)) {
      state.found.add(word);
      state.stats.wordsFound += 1;
      saveStats();
      setMessage(`Found ${word.toUpperCase()}`, "good");
      renderAnswers();
      flashAnswer(word);
      clearSelection();
      if (state.found.size === state.puzzle.solutions.length) completePuzzle();
      return;
    }

    if (state.found.has(word)) {
      setMessage(`${word.toUpperCase()} is already found`, "bad");
    } else {
      setMessage(`${word.toUpperCase()} is not in this puzzle`, "bad");
    }
    markInvalid();
  }

  function flashAnswer(word) {
    const placement = state.puzzle.layout.placementsByWord.get(word);
    if (!placement) return;
    const cells = placement.keys
      .map((key) => els.answers.querySelector(`[data-key="${key}"]`))
      .filter(Boolean);
    cells.forEach((cell) => cell.classList.add("complete-flash"));
    cells[0]?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    window.setTimeout(
      () => cells.forEach((cell) => cell.classList.remove("complete-flash")),
      700
    );
  }

  function markInvalid() {
    state.selected.forEach((tile) => tile.classList.add("invalid"));
    window.setTimeout(clearSelection, 430);
  }

  function completePuzzle() {
    const seconds = elapsedSeconds();
    clearInterval(state.timerId);
    state.stats.puzzlesDone += 1;
    state.stats.totalTimeSeconds += seconds;
    if (!state.stats.bestTimeSeconds || seconds < state.stats.bestTimeSeconds) {
      state.stats.bestTimeSeconds = seconds;
    }
    saveStats();
    updateStatsUI();
    setMessage(`Puzzle complete in ${formatTime(seconds)}`, "good");
  }

  function revealHint() {
    const available = [...state.puzzle.layout.cells.entries()].filter(([key, cell]) => {
      if (state.hints.has(key)) return false;
      const words = [...cell.words];
      if (words.some((word) => state.found.has(word))) return false;
      return words.some((word) => !state.found.has(word));
    });

    if (!available.length) {
      setMessage("No more hint letters available", "bad");
      return;
    }

    const [key] = available[Math.floor(Math.random() * available.length)];
    state.hints.add(key);
    state.stats.hintsUsed += 1;
    saveStats();
    renderAnswers();
    setMessage("Hint placed in the grid", "good");
  }

  function revealAll() {
    if (state.revealed) return;
    state.revealed = true;
    clearInterval(state.timerId);
    renderAnswers();
    setMessage("Puzzle revealed. Start a new one when ready.");
  }

  function onTileClick(event) {
    const tile = event.target.closest(".letter-tile");
    if (!tile) return;
    addTile(tile);
  }

  function shuffleLetters() {
    if (!state.puzzle) return;
    state.puzzle.letters = shuffle(state.puzzle.letters);
    renderWheel();
    clearSelection();
  }

  els.wheel.addEventListener("click", onTileClick);
  els.hintBtn.addEventListener("click", revealHint);
  els.shuffleBtn.addEventListener("click", shuffleLetters);
  els.newPuzzleBtn.addEventListener("click", startPuzzle);
  els.clearBtn.addEventListener("click", clearSelection);
  els.submitBtn.addEventListener("click", submitSelection);
  els.giveUpBtn.addEventListener("click", revealAll);

  if (!WORDS.length) {
    setMessage("Word list failed to load.", "bad");
    return;
  }
  startPuzzle();
})();
