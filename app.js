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
    bgAudio: document.getElementById("bgAudio"),
    correctAudio: document.getElementById("correctAudio"),
    longestAudio: document.getElementById("longestAudio"),
    timer: document.getElementById("timer"),
    foundCount: document.getElementById("foundCount"),
    puzzlesDone: document.getElementById("puzzlesDone"),
    bestTime: document.getElementById("bestTime"),
    hintBtn: document.getElementById("hintBtn"),
    hintLabel: document.getElementById("hintLabel"),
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
    targetSolutions: 12,
    letterLengths: [4, 5, 6, 7, 8],
    letterLengthWeights: [1, 3, 8, 4, 2]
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
    bonusFound: new Set(),
    hintCredits: 0,
    hints: new Set(),
    selected: [],
    startedAt: 0,
    timerId: 0,
    started: false,
    revealed: false,
    stats: loadStats()
  };

  const WORD_DETAILS = WORDS.map((word, rank) => makeWordDetails(word, rank));
  const SEED_CANDIDATES = makeSeedCandidates();
  const SEED_CANDIDATES_BY_LENGTH = groupCandidatesByLength(SEED_CANDIDATES);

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

  function groupCandidatesByLength(candidates) {
    return candidates.reduce((groups, candidate) => {
      if (!groups[candidate.length]) groups[candidate.length] = [];
      groups[candidate.length].push(candidate);
      return groups;
    }, {});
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
    const lengths = PUZZLE_CONFIG.letterLengths;
    const weights = PUZZLE_CONFIG.letterLengthWeights;
    const roll = Math.random() * weights.reduce((sum, weight) => sum + weight, 0);
    let running = 0;
    for (let index = 0; index < lengths.length; index += 1) {
      running += weights[index];
      if (roll <= running) return lengths[index];
    }
    return 6;
  }

  function generatePuzzle() {
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;
    const targetLength = pickLength();

    for (let attempt = 0; attempt < 1600; attempt += 1) {
      const length = attempt < 900 ? targetLength : pickLength();
      const sameLength = SEED_CANDIDATES_BY_LENGTH[length] || [];
      const candidate = sameLength[Math.floor(Math.random() * sameLength.length)];
      if (!candidate) continue;

      const evaluation = evaluateCandidate(candidate);
      if (evaluation.layout && validateGridIntegrity(evaluation.layout) && evaluation.score < bestScore) {
        bestScore = evaluation.score;
        best = {
          letters: shuffle(candidate.letters),
          solutions: evaluation.solutions,
          validWords: evaluation.validWords,
          layout: evaluation.layout,
          seed: candidate.seed,
          score: evaluation.score
        };
      }

      if (evaluation.accepted && (length === targetLength || evaluation.score <= 8)) {
        return {
          letters: shuffle(candidate.letters),
          solutions: evaluation.solutions,
          validWords: evaluation.validWords,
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
    const puzzleGrid = buildPuzzleGrid(solutionDetails, candidate);
    const solutions = puzzleGrid.solutions;
    const total = solutions.length;
    const lengthCounts = new Map();
    let rankTotal = 0;
    for (const detail of puzzleGrid.details) {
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
      layout = puzzleGrid.layout;
      const isCleanGrid = validateGridIntegrity(layout);
      const placedShare = layout.placements.length / total;
      layoutPenalty =
        (1 - placedShare) * 120 +
        Math.max(0, total * 0.55 - layout.overlaps) * 2.6 +
        layout.area * 0.03 +
        (isCleanGrid ? 0 : 200);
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
        layout.placements.length === total &&
        validateGridIntegrity(layout),
      score,
      solutions,
      validWords: solutionDetails.map((detail) => detail.word),
      layout
    };
  }

  function buildPuzzleGrid(solutionDetails, candidate) {
    const sortedDetails = [...solutionDetails].sort(
      (a, b) => a.length - b.length || a.word.localeCompare(b.word)
    );
    if (sortedDetails.length <= PUZZLE_CONFIG.maxSolutions) {
      const solutions = sortedDetails.map((detail) => detail.word);
      return {
        details: sortedDetails,
        solutions,
        layout: buildWordGrid(solutions)
      };
    }

    return buildSubsetGrid(solutionDetails, candidate);
  }

  function buildSubsetGrid(solutionDetails, candidate) {
    let best = null;
    const pool = [...solutionDetails].sort((a, b) => a.rank - b.rank);
    const fullLength = pool.filter((detail) => detail.length === candidate.length);
    const longCommon = [...pool].sort((a, b) => b.length - a.length || a.rank - b.rank);
    const starters = uniqueDetails([...fullLength.slice(0, 8), ...longCommon.slice(0, 8)]);

    for (let attempt = 0; attempt < 28; attempt += 1) {
      const starter = starters[attempt % starters.length] || pool[0];
      if (!starter) break;

      const layout = createEmptyLayout();
      placeFirstWord(layout, starter.word, attempt % 2 === 0 ? "V" : "H");
      const selected = [starter];
      const used = new Set([starter.word]);

      while (selected.length < PUZZLE_CONFIG.targetSolutions) {
        const placement = findBestSubsetPlacement(layout, pool, used);
        if (!placement) break;
        placeWord(layout, placement.detail.word, placement.x, placement.y, placement.dir);
        selected.push(placement.detail);
        used.add(placement.detail.word);
      }

      finishLayout(layout);
      if (!validateGridIntegrity(layout)) continue;
      const candidateResult = {
        details: selected.sort((a, b) => a.length - b.length || a.word.localeCompare(b.word)),
        layout
      };
      if (!best || compareSubsetResults(candidateResult, best) > 0) best = candidateResult;
    }

    if (!best) {
      const details = pool.slice(0, PUZZLE_CONFIG.maxSolutions);
      return {
        details,
        solutions: details.map((detail) => detail.word).sort((a, b) => a.length - b.length || a.localeCompare(b)),
        layout: buildWordGrid(details.map((detail) => detail.word))
      };
    }

    return {
      details: best.details,
      solutions: best.details.map((detail) => detail.word),
      layout: best.layout
    };
  }

  function uniqueDetails(details) {
    const seen = new Set();
    return details.filter((detail) => {
      if (seen.has(detail.word)) return false;
      seen.add(detail.word);
      return true;
    });
  }

  function findBestSubsetPlacement(layout, pool, used) {
    let best = null;
    for (const detail of pool) {
      if (used.has(detail.word)) continue;
      const placement = findBestPlacement(layout, detail.word);
      if (!placement) continue;
      const score =
        placement.score +
        detail.length * 2.8 -
        (detail.length === 3 ? 5 : 0) -
        detail.rank / 700;
      if (!best || score > best.score) {
        best = { ...placement, detail, score };
      }
    }
    return best;
  }

  function compareSubsetResults(a, b) {
    if (a.details.length !== b.details.length) return a.details.length - b.details.length;
    const aDistance = Math.abs(a.details.length - PUZZLE_CONFIG.targetSolutions);
    const bDistance = Math.abs(b.details.length - PUZZLE_CONFIG.targetSolutions);
    if (aDistance !== bDistance) return bDistance - aDistance;
    if (a.layout.overlaps !== b.layout.overlaps) return a.layout.overlaps - b.layout.overlaps;
    return b.layout.area - a.layout.area;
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
    const side = sideDelta(dir);
    let overlaps = 0;
    const before = layout.cells.get(`${x - delta.dx},${y - delta.dy}`);
    const after = layout.cells.get(`${x + word.length * delta.dx},${y + word.length * delta.dy}`);
    if (before || after) return { valid: false, overlaps: 0 };

    for (let index = 0; index < word.length; index += 1) {
      const key = `${x + index * delta.dx},${y + index * delta.dy}`;
      const cell = layout.cells.get(key);
      if (cell) {
        if (cell.letter !== word[index] || cell.dirs.has(dir)) {
          return { valid: false, overlaps: 0 };
        }
        overlaps += 1;
        continue;
      }

      const cellX = x + index * delta.dx;
      const cellY = y + index * delta.dy;
      const firstSide = layout.cells.get(`${cellX + side.dx},${cellY + side.dy}`);
      const secondSide = layout.cells.get(`${cellX - side.dx},${cellY - side.dy}`);
      if (firstSide || secondSide) {
        return { valid: false, overlaps: 0 };
      }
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
      layout.bounds = {
        minX: Math.min(layout.bounds.minX, cellX),
        minY: Math.min(layout.bounds.minY, cellY),
        maxX: Math.max(layout.bounds.maxX, cellX),
        maxY: Math.max(layout.bounds.maxY, cellY)
      };
    }
    const placement = { word, x, y, dir, keys };
    layout.placements.push(placement);
    layout.placementsByWord.set(word, placement);
  }

  function directionDelta(dir) {
    return dir === "H" ? { dx: 1, dy: 0 } : { dx: 0, dy: 1 };
  }

  function sideDelta(dir) {
    return dir === "H" ? { dx: 0, dy: 1 } : { dx: 1, dy: 0 };
  }

  function validateGridIntegrity(layout) {
    if (!layout || !layout.cells.size) return false;
    const intended = new Set(
      layout.placements.map((placement) => `${placement.dir}:${placement.keys.join("|")}`)
    );
    const sequences = [
      ...collectGridSequences(layout, "H"),
      ...collectGridSequences(layout, "V")
    ];
    return sequences.every((sequence) => intended.has(sequence));
  }

  function collectGridSequences(layout, dir) {
    const sequences = [];
    const delta = directionDelta(dir);
    const bounds = layout.bounds;
    for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
        if (!layout.cells.has(`${x},${y}`)) continue;
        const previous = `${x - delta.dx},${y - delta.dy}`;
        if (layout.cells.has(previous)) continue;

        const keys = [];
        let nextX = x;
        let nextY = y;
        while (layout.cells.has(`${nextX},${nextY}`)) {
          keys.push(`${nextX},${nextY}`);
          nextX += delta.dx;
          nextY += delta.dy;
        }
        if (keys.length > 1) sequences.push(`${dir}:${keys.join("|")}`);
      }
    }
    return sequences;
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
    state.bonusFound = new Set();
    state.hintCredits = 0;
    state.hints = new Set();
    state.selected = [];
    state.startedAt = Date.now();
    state.started = true;
    state.revealed = false;
    clearInterval(state.timerId);
    state.timerId = window.setInterval(updateTimer, 500);
    renderWheel();
    renderAnswers();
    updateStatsUI();
    updateHintButton();
    updateTimer();
    setMessage("Tap letters, then press Enter");
  }

  function resetToIdle() {
    clearInterval(state.timerId);
    state.timerId = 0;
    state.started = false;
    state.puzzle = null;
    state.found = new Set();
    state.bonusFound = new Set();
    state.hints = new Set();
    state.hintCredits = 0;
    state.selected = [];
    els.wheel.replaceChildren();
    els.answers.replaceChildren();
    els.currentWord.textContent = "";
    els.foundCount.textContent = "0/0";
    els.timer.textContent = "00:00";
    els.newPuzzleBtn.querySelector("span:last-child").textContent = "Start";
    updateStatsUI();
    updateHintButton();
    setMessage("Press Start to begin");
  }

  function renderWheel() {
    els.wheel.querySelectorAll(".letter-tile").forEach((tile) => tile.remove());
    els.newPuzzleBtn.querySelector("span:last-child").textContent = "New";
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
    if (!state.puzzle) return;
    const word = selectedWord();
    if (!word) return;
    if (word.length < 3) {
      setMessage("Words need at least 3 letters", "bad");
      markInvalid();
      return;
    }

    if (state.found.has(word) || state.bonusFound.has(word)) {
      setMessage(`${word.toUpperCase()} is already found`, "bad");
      markInvalid();
      return;
    }

    if (state.puzzle.solutions.includes(word) && !state.found.has(word)) {
      state.found.add(word);
      state.stats.wordsFound += 1;
      saveStats();
      setMessage(`Found ${word.toUpperCase()}`, "good");
      playGuessSound(word);
      renderAnswers();
      flashAnswer(word);
      clearSelection();
      if (state.found.size === state.puzzle.solutions.length) completePuzzle();
      return;
    }

    if (state.puzzle.validWords.includes(word)) {
      state.bonusFound.add(word);
      state.stats.wordsFound += 1;
      saveStats();
      const bonusProgress = state.bonusFound.size % 3;
      if (bonusProgress === 0) {
        state.hintCredits += 1;
        setMessage(`Bonus word ${word.toUpperCase()}. Hint earned`, "good");
      } else {
        setMessage(`Bonus word ${word.toUpperCase()} (${bonusProgress}/3 to hint)`, "good");
      }
      updateHintButton();
      clearSelection();
      return;
    }

    setMessage(`${word.toUpperCase()} is not in this puzzle`, "bad");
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
    if (!state.puzzle) return;
    if (state.hintCredits <= 0) {
      setMessage("Find 3 bonus words to earn a hint", "bad");
      return;
    }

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
    state.hintCredits -= 1;
    state.stats.hintsUsed += 1;
    saveStats();
    renderAnswers();
    updateHintButton();
    setMessage("Hint placed in the grid", "good");
  }

  function updateHintButton() {
    els.hintLabel.textContent = `Hint ${state.hintCredits}`;
    els.hintBtn.disabled = state.hintCredits <= 0;
  }

  function revealAll() {
    if (!state.puzzle) return;
    if (state.revealed) return;
    state.revealed = true;
    clearInterval(state.timerId);
    renderAnswers();
    setMessage("Puzzle revealed. Start a new one when ready.");
  }

  function onTileClick(event) {
    if (!state.puzzle) return;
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

  function startBackgroundAudio() {
    if (!els.bgAudio) return;
    els.bgAudio.volume = 0.35;
    els.bgAudio.play().catch(() => {});
  }

  function playGuessSound(word) {
    const longestLength = Math.max(...state.puzzle.solutions.map((solution) => solution.length));
    playSound(word.length === longestLength ? els.longestAudio : els.correctAudio);
  }

  function playSound(audio) {
    if (!audio) return;
    audio.currentTime = 0;
    audio.play().catch(() => {});
  }

  els.wheel.addEventListener("click", onTileClick);
  els.hintBtn.addEventListener("click", revealHint);
  els.shuffleBtn.addEventListener("click", shuffleLetters);
  els.newPuzzleBtn.addEventListener("click", startPuzzle);
  els.clearBtn.addEventListener("click", clearSelection);
  els.submitBtn.addEventListener("click", submitSelection);
  els.giveUpBtn.addEventListener("click", revealAll);
  window.addEventListener("pointerdown", startBackgroundAudio, { once: true });
  window.addEventListener("keydown", startBackgroundAudio, { once: true });

  if (!WORDS.length) {
    setMessage("Word list failed to load.", "bad");
    return;
  }
  resetToIdle();
})();
