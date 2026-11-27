const GAME_DURATION = 30;
const $ = selector => document.querySelector(selector);

const board = $('#board');
const scoreLabel = $('#score');
const timeLabel = $('#time');
const bestLabel = $('#best');
const recordLabel = $('#record-label');
const difficultySelect = $('#difficulty');
const finalStats = $('#final-stats');
const accuracyLabel = $('#accuracy');
const missesLabel = $('#misses');
const message = $('#message');
const comboDisplay = $('#combo-display');
const detailAccuracy = $('#detail-accuracy');
const detailMisses = $('#detail-misses');
const detailCombo = $('#detail-combo');
const detailBestCombo = $('#detail-best-combo');
const startButton = $('#start');
const startLabel = startButton;
const abandonButton = $('#abandon');
const pauseButton = $('#pause');
const soundButton = $('#sound');
const cells = [];

const state = {
    score: 0,
    remainingMs: GAME_DURATION * 1000,
    endTime: 0,
    activeCell: -1,
    activeType: 'gold',
    hits: 0,
    misses: 0,
    combo: 0,
    bestCombo: 0,
    status: 'ready',
    starDeadline: 0,
    starRemaining: 0,
    difficulty: difficultySelect.value,
    soundEnabled: true
};

const intervals = { facile: 1500, normal: 1100, dur: 650, impossible: 400 };
const redChances = { facile: 0.05, normal: 0.15, dur: 0.25, impossible: 0.40 };
const starNames = {
    gold: 'étoile dorée',
    blue: 'étoile bleue',
    rare: 'étoile rare',
    red: 'piège rouge'
};
let tickTimer;
let starTimer;
let countdownTimer;
let audioContext;
let displayedSeconds = GAME_DURATION;

function clearTimers() {
    clearInterval(tickTimer);
    clearTimeout(starTimer);
    clearTimeout(countdownTimer);
}

function setMessage(text, className = '') {
    message.textContent = text;
    message.className = className;
}

function recordKey(level) {
    return `lumiere-record-${level}`;
}

function getRecord(level) {
    try {
        const value = Number(localStorage.getItem(recordKey(level))
            ?? (level === 'normal' ? localStorage.getItem('lumiere-record') : 0)
            ?? 0);
        return Number.isFinite(value) && value >= 0 ? value : 0;
    } catch (error) {
        console.warn('Impossible de lire le record local.', error);
        return 0;
    }
}

function saveRecord(level, value) {
    try {
        localStorage.setItem(recordKey(level), String(value));
    } catch (error) {
        console.warn('Impossible de sauvegarder le record local.', error);
        return false;
    }
    return true;
}

function updateRecord() {
    recordLabel.textContent = `Record ${state.difficulty}`;
    bestLabel.textContent = getRecord(state.difficulty);
}

function updateStats() {
    const attempts = state.hits + state.misses;
    const accuracy = attempts ? Math.round(state.hits / attempts * 100) : 100;
    accuracyLabel.textContent = `${accuracy}%`;
    missesLabel.textContent = state.misses;
    detailAccuracy.textContent = `${accuracy}%`;
    detailMisses.textContent = state.misses;
    detailCombo.textContent = state.combo;
    detailBestCombo.textContent = state.bestCombo;

    if (state.combo) {
        const multiplier = 1 + Math.floor(state.combo / 5);
        comboDisplay.textContent = `Combo ×${state.combo} · multiplicateur ×${multiplier}`;
    } else {
        comboDisplay.textContent = '';
    }
    return accuracy;
}

function updateClock(force = false) {
    const seconds = Math.ceil(state.remainingMs / 1000);
    if (force || seconds !== displayedSeconds) {
        timeLabel.textContent = `${seconds} s`;
        displayedSeconds = seconds;
    }
}

function startClock() {
    clearInterval(tickTimer);
    state.endTime = Date.now() + state.remainingMs;
    tickTimer = setInterval(() => {
        state.remainingMs = Math.max(0, state.endTime - Date.now());
        updateClock();
        if (state.remainingMs === 0) endGame();
    }, 250);
}

function playTone(type, from, to, duration, volume) {
    if (!state.soundEnabled) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
        audioContext ??= new AudioContextClass();
        if (audioContext.state === 'suspended') {
            audioContext.resume().catch(error => console.warn('Impossible de reprendre le son.', error));
        }
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const now = audioContext.currentTime;
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(from, now);
        oscillator.frequency.linearRampToValueAtTime(to, now + duration);
        gain.gain.setValueAtTime(volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(now);
        oscillator.stop(now + duration);
    } catch (error) {
        console.warn('Impossible de jouer le son.', error);
    }
}

function animateCell(cell, className) {
    cell.classList.remove(className);
    void cell.offsetWidth;
    cell.classList.add(className);
    setTimeout(() => cell.classList.remove(className), 300);
}

function registerMiss(cell, penalty = 1, feedback = 'Raté !') {
    state.misses++;
    state.combo = 0;
    state.score -= penalty;
    scoreLabel.textContent = state.score;
    updateStats();
    setMessage(`${feedback} −${penalty} point${penalty > 1 ? 's' : ''}.`);
    playTone('triangle', 330, 110, 0.16, 0.1);
    if (cell) animateCell(cell, 'miss');
}

function currentStarDelay() {
    const elapsed = GAME_DURATION - Math.ceil(state.remainingMs / 1000);
    return Math.max(180, intervals[state.difficulty] - Math.floor(elapsed / 10) * 150);
}

function scheduleStarExpiry(delay) {
    state.starRemaining = delay;
    state.starDeadline = Date.now() + delay;
    starTimer = setTimeout(() => {
        if (state.status !== 'playing') return;
        if (state.activeType !== 'red') registerMiss();
        showStar();
    }, delay);
}

function showStar() {
    clearTimeout(starTimer);
    const previousCell = cells[state.activeCell];
    if (previousCell) {
        previousCell.classList.remove('active', 'star-blue', 'star-red', 'star-rare');
        previousCell.setAttribute('aria-label', `Case ${state.activeCell + 1}`);
    }

    const choices = state.activeCell < 0 ? cells.length : cells.length - 1;
    let next = Math.floor(Math.random() * choices);
    if (state.activeCell >= 0 && next >= state.activeCell) next++;
    state.activeCell = next;

    const roll = Math.random();
    const redChance = redChances[state.difficulty];
    state.activeType = roll < 0.08
        ? 'rare'
        : roll < 0.28
            ? 'blue'
            : roll < 0.28 + redChance
                ? 'red'
                : 'gold';

    const cell = cells[next];
    cell.classList.add('active');
    if (state.activeType !== 'gold') cell.classList.add(`star-${state.activeType}`);
    cell.setAttribute('aria-label', `Case ${next + 1}, ${starNames[state.activeType]}`);

    scheduleStarExpiry(currentStarDelay());
}

function handleCell(index) {
    if (state.status !== 'playing') return;
    const cell = cells[index];
    if (index !== state.activeCell) {
        registerMiss(cell);
        return;
    }
    if (state.activeType === 'red') {
        registerMiss(cell, 2, 'Piège rouge !');
        showStar();
        return;
    }

    state.hits++;
    state.combo++;
    state.bestCombo = Math.max(state.bestCombo, state.combo);
    const multiplier = 1 + Math.floor(state.combo / 5);
    const points = (state.activeType === 'blue' ? 3 : state.activeType === 'rare' ? 5 : 1) * multiplier;
    state.score += points;
    scoreLabel.textContent = state.score;
    updateStats();
    setMessage(`+${points} point${points > 1 ? 's' : ''}`);
    playTone('sine', 880, 1320, 0.12, 0.1);
    animateCell(cell, 'hit');
    showStar();
}

function resetBoard() {
    clearTimeout(starTimer);
    state.activeCell = -1;
    board.classList.remove('paused', 'ending');
    cells.forEach((cell, index) => {
        cell.className = 'cell';
        cell.disabled = true;
        cell.setAttribute('aria-label', `Case ${index + 1}`);
    });
}

function endGame() {
    clearTimers();
    resetBoard();
    state.status = 'finished';
    board.classList.add('ending');

    const best = getRecord(state.difficulty);
    const isRecord = state.score > best;
    if (isRecord) saveRecord(state.difficulty, state.score);

    const accuracy = updateStats();
    finalStats.hidden = false;
    const result = isRecord ? 'Nouveau record ! ' : '';
    setMessage(`${result}${state.score} points · ${accuracy}% de précision`, 'end');
    updateRecord();
    playTone('sine', 660, 440, 0.25, 0.1);
    setIdleUI('Rejouer');
}

function setIdleUI(label) {
    startLabel.textContent = label;
    startButton.disabled = false;
    difficultySelect.disabled = false;
    abandonButton.hidden = true;
    pauseButton.hidden = true;
}

function pauseGame() {
    if (state.status !== 'playing') return;
    state.remainingMs = Math.max(0, state.endTime - Date.now());
    state.starRemaining = Math.max(0, state.starDeadline - Date.now());
    clearTimers();
    state.status = 'paused';
    board.classList.add('paused');
    cells.forEach(cell => { cell.disabled = true; });
    pauseButton.textContent = 'Reprendre';
    setMessage('Partie en pause.');
    updateClock();
}

function resumeGame() {
    state.status = 'playing';
    board.classList.remove('paused');
    cells.forEach(cell => { cell.disabled = false; });
    pauseButton.textContent = 'Pause';
    setMessage('Partie reprise.');
    scheduleStarExpiry(state.starRemaining);
    startClock();
}

function abandonGame() {
    clearTimers();
    resetBoard();
    state.status = 'ready';
    finalStats.hidden = true;
    setIdleUI('Rejouer');
    setMessage('Partie abandonnée.');
}

function startGame() {
    clearTimers();
    resetBoard();
    Object.assign(state, {
        score: 0,
        remainingMs: GAME_DURATION * 1000,
        hits: 0,
        misses: 0,
        combo: 0,
        bestCombo: 0,
        activeType: 'gold',
        starRemaining: 0,
        status: 'countdown'
    });
    scoreLabel.textContent = '0';
    updateClock(true);
    updateStats();
    finalStats.hidden = true;
    startLabel.textContent = 'Préparation';
    startButton.disabled = true;
    abandonButton.hidden = false;
    pauseButton.hidden = true;
    difficultySelect.disabled = true;
    setMessage('Prépare-toi...', 'countdown');

    let count = 3;
    const countdown = () => {
        if (state.status !== 'countdown') return;
        setMessage(String(count), 'countdown');
        if (count > 1) {
            count--;
            countdownTimer = setTimeout(countdown, 700);
            return;
        }
        countdownTimer = setTimeout(() => {
            if (state.status !== 'countdown') return;
            state.status = 'playing';
            startLabel.textContent = 'En cours';
            pauseButton.hidden = false;
            cells.forEach(cell => { cell.disabled = false; });
            setMessage('Partez !', 'go');
            showStar();
            startClock();
        }, 700);
    };
    countdown();
}

for (let index = 0; index < 9; index++) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'cell';
    cell.dataset.key = String(index + 1);
    cell.disabled = true;
    cells.push(cell);
    board.appendChild(cell);
}

board.addEventListener('click', event => {
    if (!(event.target instanceof Element)) return;
    const cell = event.target.closest('.cell');
    if (!cell) return;
    handleCell(Number(cell.dataset.key) - 1);
});

document.addEventListener('keydown', event => {
    if (event.repeat || event.target.isContentEditable || event.target.matches('input, select, textarea')) return;
    const index = event.code.startsWith('Digit')
        ? event.code.charCodeAt(5) - 49
        : event.code.startsWith('Numpad')
            ? event.code.charCodeAt(6) - 49
            : event.key.length === 1
                ? event.key.charCodeAt(0) - 49
                : -1;
    if (index < 0 || index > 8 || state.status !== 'playing') return;
    event.preventDefault();
    handleCell(index);
});

difficultySelect.addEventListener('change', () => {
    state.difficulty = difficultySelect.value;
    updateRecord();
});

soundButton.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    soundButton.textContent = `Son : ${state.soundEnabled ? 'actif' : 'coupé'}`;
    soundButton.setAttribute('aria-pressed', String(!state.soundEnabled));
});

startButton.addEventListener('click', startGame);
abandonButton.addEventListener('click', abandonGame);
pauseButton.addEventListener('click', () => {
    if (state.status === 'playing') pauseGame();
    else if (state.status === 'paused') resumeGame();
});

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.status === 'playing') pauseGame();
});

updateRecord();
