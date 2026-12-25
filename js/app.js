/**
 * ==========================================================================
 * PARQUÉS TRACKER - APLICACIÓN PRINCIPAL (CON SQLITE + SOPLADO + PENITENCIAS)
 * ==========================================================================
 * Manejo de estado, pantallas, flujo de 2 clics para capturas, 1 clic para
 * soplados, cálculo de penitencias ($200), cronómetro y persistencia real en
 * base de datos SQLite vía API REST (con respaldo localStorage offline).
 */

// Definición de los 6 colores oficiales de Parqués
const PARQUES_COLORS = [
  { id: 'yellow', name: 'Amarillo', hex: '#facc15', bg: 'rgba(250, 204, 21, 0.18)', glow: 'rgba(250, 204, 21, 0.4)', text: '#0f172a' },
  { id: 'green',  name: 'Verde',    hex: '#22c55e', bg: 'rgba(34, 197, 94, 0.18)',  glow: 'rgba(34, 197, 94, 0.4)',  text: '#ffffff' },
  { id: 'blue',   name: 'Azul',     hex: '#3b82f6', bg: 'rgba(59, 130, 246, 0.18)', glow: 'rgba(59, 130, 246, 0.4)', text: '#ffffff' },
  { id: 'purple', name: 'Morado',   hex: '#a855f7', bg: 'rgba(168, 85, 247, 0.18)', glow: 'rgba(168, 85, 247, 0.4)', text: '#ffffff' },
  { id: 'red',    name: 'Rojo',     hex: '#ef4444', bg: 'rgba(239, 68, 68, 0.18)',   glow: 'rgba(239, 68, 68, 0.4)',   text: '#ffffff' },
  { id: 'orange', name: 'Naranja',  hex: '#f97316', bg: 'rgba(249, 115, 22, 0.18)', glow: 'rgba(249, 115, 22, 0.4)', text: '#ffffff' }
];

const PENALTY_AMOUNT = 200;

// Estado global de la aplicación
const AppState = {
  setupPlayers: [
    { id: 'p1', name: 'Jugador 1', colorId: 'green' },
    { id: 'p2', name: 'Jugador 2', colorId: 'red' },
    { id: 'p3', name: 'Jugador 3', colorId: 'blue' },
    { id: 'p4', name: 'Jugador 4', colorId: 'yellow' }
  ],
  activeMatch: null, // { id, startTime, penaltyAmount, players: [...], history: [...] }
  currentKiller: null,
  timerInterval: null,
  toastTimeout: null,
  dbConnected: false
};

// ==========================================================================
// CLIENTE API REST PARA BASE DE DATOS SQLITE
// ==========================================================================
const ApiClient = {
  async request(url, options = {}) {
    try {
      const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      AppState.dbConnected = true;
      updateDbSyncBadge(true);
      return await res.json();
    } catch (err) {
      AppState.dbConnected = false;
      updateDbSyncBadge(false);
      console.warn('API offline / modo local:', err.message);
      return null;
    }
  },

  getActiveMatch() {
    return this.request('/api/match/active', { method: 'GET' });
  },

  createMatch(match) {
    return this.request('/api/match', {
      method: 'POST',
      body: JSON.stringify(match)
    });
  },

  addEvent(matchId, event) {
    return this.request(`/api/match/${encodeURIComponent(matchId)}/events`, {
      method: 'POST',
      body: JSON.stringify(event)
    });
  },

  undoLastEvent(matchId) {
    return this.request(`/api/match/${encodeURIComponent(matchId)}/events/last`, {
      method: 'DELETE'
    });
  },

  deleteEvent(matchId, eventId) {
    return this.request(`/api/match/${encodeURIComponent(matchId)}/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE'
    });
  },

  restartMatch(matchId) {
    return this.request(`/api/match/${encodeURIComponent(matchId)}/restart`, {
      method: 'POST'
    });
  },

  finishMatch(matchId) {
    return this.request(`/api/match/${encodeURIComponent(matchId)}/finish`, {
      method: 'POST'
    });
  }
};

function updateDbSyncBadge(connected) {
  const badge = document.getElementById('db-sync-badge');
  if (!badge) return;
  if (connected) {
    badge.textContent = '● Guardado en BD';
    badge.classList.remove('offline');
  } else {
    badge.textContent = '● Guardado local';
    badge.classList.add('offline');
  }
}

// ==========================================================================
// INICIALIZACIÓN
// ==========================================================================
document.addEventListener('DOMContentLoaded', async () => {
  initSetupScreen();
  initSoundButton();
  initEventListeners();
  initBackNavigationGuard();
  await restoreActiveMatchOnBoot();
});

/**
 * Al abrir o recargar la página (por ejemplo si el usuario salió sin querer),
 * consulta primero la base de datos SQLite y reanuda automáticamente la partida activa.
 */
async function restoreActiveMatchOnBoot() {
  const dbRes = await ApiClient.getActiveMatch();
  if (dbRes && dbRes.match && dbRes.match.players && dbRes.match.players.length >= 2) {
    AppState.activeMatch = dbRes.match;
    saveMatchToLocalStorage();
    // Sincronizar también la lista de setup con los jugadores de la partida activa
    AppState.setupPlayers = dbRes.match.players.map(p => ({
      id: p.id,
      name: p.name,
      colorId: p.colorId
    }));
    saveSetupToStorage();
    renderSetupPlayers();

    // Reanudar automáticamente la partida en curso
    switchToScreen('game-screen');
    startTimer();
    renderGameBoard();
    updateUndoButton();
    showSimpleToast('✅ Partida restaurada automáticamente');
    return;
  }

  // Respaldo: revisar localStorage si el servidor no tenía partida activa o estaba offline
  checkSavedMatchLocal();
}

// ==========================================================================
// 1. CONFIGURACIÓN DE JUGADORES (SETUP SCREEN)
// ==========================================================================
function initSetupScreen() {
  const savedSetup = localStorage.getItem('parques_setup_players');
  if (savedSetup) {
    try {
      const parsed = JSON.parse(savedSetup);
      if (Array.isArray(parsed) && parsed.length >= 2) {
        AppState.setupPlayers = parsed;
      }
    } catch (e) {
      console.warn('Error leyendo setup guardado', e);
    }
  }
  renderSetupPlayers();
}

function renderSetupPlayers() {
  const container = document.getElementById('players-setup-list');
  const countBadge = document.getElementById('player-count-badge');
  const btnAdd = document.getElementById('btn-add-player');

  if (!container) return;
  container.innerHTML = '';

  countBadge.textContent = `${AppState.setupPlayers.length} Jugadores`;

  btnAdd.disabled = AppState.setupPlayers.length >= 6;
  btnAdd.classList.toggle('disabled', btnAdd.disabled);

  const takenColors = AppState.setupPlayers.map(p => p.colorId);

  AppState.setupPlayers.forEach((player, index) => {
    const colorObj = PARQUES_COLORS.find(c => c.id === player.colorId) || PARQUES_COLORS[0];
    const row = document.createElement('div');
    row.className = 'player-setup-row';
    row.style.setProperty('--player-color', colorObj.hex);

    const mainDiv = document.createElement('div');
    mainDiv.className = 'player-setup-main';

    const tokenBadge = document.createElement('div');
    tokenBadge.className = 'player-token-badge';
    tokenBadge.style.backgroundColor = colorObj.hex;
    tokenBadge.style.color = colorObj.text;
    tokenBadge.textContent = (index + 1);

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'player-input-name';
    nameInput.placeholder = `Jugador ${index + 1}`;
    nameInput.value = player.name;
    nameInput.maxLength = 16;
    nameInput.addEventListener('input', (e) => {
      player.name = e.target.value.trim() || `Jugador ${index + 1}`;
      saveSetupToStorage();
    });

    mainDiv.appendChild(tokenBadge);
    mainDiv.appendChild(nameInput);

    if (AppState.setupPlayers.length > 2) {
      const btnRemove = document.createElement('button');
      btnRemove.type = 'button';
      btnRemove.className = 'btn-remove-player';
      btnRemove.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      `;
      btnRemove.addEventListener('click', () => removeSetupPlayer(player.id));
      mainDiv.appendChild(btnRemove);
    }

    const chipsDiv = document.createElement('div');
    chipsDiv.className = 'color-picker-chips';

    PARQUES_COLORS.forEach(c => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'color-chip';
      chip.style.backgroundColor = c.hex;
      chip.title = c.name;

      const isSelected = player.colorId === c.id;
      const isTaken = takenColors.includes(c.id);

      if (isSelected) {
        chip.classList.add('selected');
        chip.innerHTML = `
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="${c.text}" stroke-width="3">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        `;
      } else if (isTaken) {
        chip.classList.add('taken');
      }

      chip.addEventListener('click', () => assignColorToPlayer(player.id, c.id));
      chipsDiv.appendChild(chip);
    });

    row.appendChild(mainDiv);
    row.appendChild(chipsDiv);
    container.appendChild(row);
  });
}

function assignColorToPlayer(playerId, newColorId) {
  window.soundCtrl.playTap();
  const player = AppState.setupPlayers.find(p => p.id === playerId);
  if (!player || player.colorId === newColorId) return;

  const otherWithColor = AppState.setupPlayers.find(p => p.colorId === newColorId && p.id !== playerId);
  if (otherWithColor) {
    otherWithColor.colorId = player.colorId;
  }

  player.colorId = newColorId;
  saveSetupToStorage();
  renderSetupPlayers();
}

function addSetupPlayer() {
  if (AppState.setupPlayers.length >= 6) return;
  window.soundCtrl.playTap();

  const takenColors = AppState.setupPlayers.map(p => p.colorId);
  const freeColor = PARQUES_COLORS.find(c => !takenColors.includes(c.id)) || PARQUES_COLORS[0];

  const newIdx = AppState.setupPlayers.length + 1;
  AppState.setupPlayers.push({
    id: 'p_' + Date.now() + Math.random().toString(36).substr(2, 4),
    name: `Jugador ${newIdx}`,
    colorId: freeColor.id
  });

  saveSetupToStorage();
  renderSetupPlayers();
}

function removeSetupPlayer(playerId) {
  if (AppState.setupPlayers.length <= 2) return;
  window.soundCtrl.playTap();
  AppState.setupPlayers = AppState.setupPlayers.filter(p => p.id !== playerId);
  saveSetupToStorage();
  renderSetupPlayers();
}

function resetSetupPlayers() {
  window.soundCtrl.playTap();
  AppState.setupPlayers = [
    { id: 'p1', name: 'Jugador 1', colorId: 'green' },
    { id: 'p2', name: 'Jugador 2', colorId: 'red' },
    { id: 'p3', name: 'Jugador 3', colorId: 'blue' },
    { id: 'p4', name: 'Jugador 4', colorId: 'yellow' }
  ];
  saveSetupToStorage();
  renderSetupPlayers();
}

function saveSetupToStorage() {
  localStorage.setItem('parques_setup_players', JSON.stringify(AppState.setupPlayers));
}

// ==========================================================================
// 2. INICIO Y GESTIÓN DE LA PARTIDA (MATCH + SQLITE)
// ==========================================================================
async function startNewGame() {
  window.soundCtrl.playTap();

  const matchPlayers = AppState.setupPlayers.map((p, idx) => {
    const colorInfo = PARQUES_COLORS.find(c => c.id === p.colorId) || PARQUES_COLORS[0];
    return {
      id: p.id,
      name: p.name || `Jugador ${idx + 1}`,
      colorId: colorInfo.id,
      colorName: colorInfo.name,
      hex: colorInfo.hex,
      bg: colorInfo.bg,
      glow: colorInfo.glow,
      text: colorInfo.text
    };
  });

  const newMatch = {
    id: 'match_' + Date.now(),
    startTime: Date.now(),
    penaltyAmount: PENALTY_AMOUNT,
    players: matchPlayers,
    history: []
  };

  AppState.activeMatch = newMatch;
  saveMatchToLocalStorage();

  switchToScreen('game-screen');
  startTimer();
  renderGameBoard();
  updateUndoButton();

  // Persistir en SQLite
  await ApiClient.createMatch(newMatch);
}

function checkSavedMatchLocal() {
  const saved = localStorage.getItem('parques_active_match');
  const btnResume = document.getElementById('btn-resume-game');
  if (saved) {
    try {
      const match = JSON.parse(saved);
      if (match && match.players && match.players.length >= 2) {
        AppState.activeMatch = match;
        if (btnResume) btnResume.classList.remove('hidden');
        return;
      }
    } catch (e) {
      console.warn('Error leyendo partida guardada', e);
    }
  }
  if (btnResume) btnResume.classList.add('hidden');
}

function resumeSavedGame() {
  if (!AppState.activeMatch) return;
  window.soundCtrl.playTap();
  switchToScreen('game-screen');
  startTimer();
  renderGameBoard();
  updateUndoButton();
}

function saveMatchToLocalStorage() {
  if (AppState.activeMatch) {
    localStorage.setItem('parques_active_match', JSON.stringify(AppState.activeMatch));
  }
}

// ==========================================================================
// 3. TABLERO DE JUEGO: COMIÓ (2 CLICS) + SOPLADO (1 CLIC) + PENITENCIAS ($200)
// ==========================================================================
function renderGameBoard() {
  const grid = document.getElementById('game-players-grid');
  if (!grid || !AppState.activeMatch) return;

  grid.innerHTML = '';

  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  updateTotalPotUI(statsMap);

  AppState.activeMatch.players.forEach(player => {
    const stat = statsMap[player.id] || {
      kills: 0, deaths: 0, soplados: 0, penitencias: 0, totalPagado: 0, net: 0
    };

    const card = document.createElement('article');
    card.className = 'player-game-card';
    card.id = `player-card-${player.id}`;
    card.style.setProperty('--player-color', player.hex);
    card.style.setProperty('--player-bg', player.bg);
    card.style.setProperty('--player-glow', player.glow);

    const formattedPenalty = StatsManager.formatMoney(stat.totalPagado);
    const isZero = stat.totalPagado === 0;

    card.innerHTML = `
      <div class="player-card-header">
        <div class="player-avatar-token">
          ${player.name.charAt(0).toUpperCase()}
        </div>
        <div class="player-card-name" title="${player.name}">
          ${player.name}
        </div>
      </div>

      <div class="player-stats-row">
        <div class="stat-item">
          <span class="stat-label">⚔️ Bajas</span>
          <span class="stat-val kills" id="stat-kills-${player.id}">${stat.kills}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">💀 Muertes</span>
          <span class="stat-val deaths" id="stat-deaths-${player.id}">${stat.deaths}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">💨 Soplo</span>
          <span class="stat-val soplados" id="stat-soplados-${player.id}">${stat.soplados}</span>
        </div>
      </div>

      <div class="player-penalty-bar ${isZero ? 'zero' : ''}" id="penalty-bar-${player.id}">
        <span class="penalty-label">💰 Pagado (${stat.penitencias})</span>
        <span class="penalty-amount" id="stat-penalty-${player.id}">${formattedPenalty}</span>
      </div>

      <div class="player-card-actions">
        <button class="btn-kill-action" type="button" data-killer-id="${player.id}">
          <span>⚔️ Comió</span>
        </button>
        <button class="btn-soplado-action" type="button" data-soplado-id="${player.id}" title="Registrar soplado (+$200)">
          <span>💨 Soplo</span>
        </button>
      </div>
    `;

    // Botón "Comió" (2 clics)
    const killBtn = card.querySelector('.btn-kill-action');
    killBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openVictimSelection(player.id);
    });

    // Botón "Soplo" (1 clic directo -> +1 soplado y +$200 penitencia)
    const sopladoBtn = card.querySelector('.btn-soplado-action');
    sopladoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      recordSoplado(player.id);
    });

    // Tocar la parte superior de la tarjeta también abre "Comió"
    card.addEventListener('click', () => {
      openVictimSelection(player.id);
    });

    grid.appendChild(card);
  });

  updateLastActionSummary();
}

function updateTotalPotUI(statsMap) {
  const potEl = document.getElementById('game-total-pot');
  if (!potEl) return;
  const totalPot = StatsManager.getTotalPot(statsMap);
  potEl.textContent = StatsManager.formatMoney(totalPot);
}

/**
 * PASO 1 (CLIC 1): Tocar al jugador que mató.
 */
function openVictimSelection(killerId) {
  if (!AppState.activeMatch) return;
  const killer = AppState.activeMatch.players.find(p => p.id === killerId);
  if (!killer) return;

  AppState.currentKiller = killer;
  window.soundCtrl.playTap();

  const sheet = document.getElementById('victim-sheet-backdrop');
  const killerNameSpan = document.getElementById('sheet-killer-name');
  const killerBadge = document.getElementById('sheet-killer-badge');
  const victimsGrid = document.getElementById('victim-buttons-grid');

  killerNameSpan.textContent = killer.name;
  killerNameSpan.style.color = killer.hex;

  killerBadge.style.backgroundColor = killer.hex;
  killerBadge.style.color = killer.text;
  killerBadge.textContent = killer.name.charAt(0).toUpperCase();

  victimsGrid.innerHTML = '';
  const eligibleVictims = AppState.activeMatch.players.filter(p => p.id !== killerId);

  eligibleVictims.forEach(victim => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'victim-touch-card';
    btn.style.setProperty('--player-color', victim.hex);
    btn.style.setProperty('--player-bg', victim.bg);
    btn.style.setProperty('--player-glow', victim.glow);

    btn.innerHTML = `
      <div class="victim-avatar-circle">
        ${victim.name.charAt(0).toUpperCase()}
      </div>
      <div class="victim-card-name">${victim.name}</div>
      <div class="victim-card-sub">${victim.colorName} · +$${PENALTY_AMOUNT}</div>
    `;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      recordKill(killer.id, victim.id);
    });

    victimsGrid.appendChild(btn);
  });

  sheet.classList.remove('hidden');
}

function closeVictimSelection() {
  const sheet = document.getElementById('victim-sheet-backdrop');
  if (sheet) sheet.classList.add('hidden');
  AppState.currentKiller = null;
}

/**
 * PASO 2 (CLIC 2): Registro instantáneo de la captura/muerte (+$200 a la víctima).
 */
async function recordKill(killerId, victimId) {
  if (!AppState.activeMatch) return;

  const killer = AppState.activeMatch.players.find(p => p.id === killerId);
  const victim = AppState.activeMatch.players.find(p => p.id === victimId);
  if (!killer || !victim) return;

  closeVictimSelection();

  const event = {
    id: 'evt_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    type: 'kill',
    killerId: killer.id,
    victimId: victim.id,
    penaltyAmount: PENALTY_AMOUNT,
    timestamp: Date.now()
  };

  AppState.activeMatch.history.push(event);
  saveMatchToLocalStorage();

  window.soundCtrl.playPenalty([40, 30, 60]); // Audio de penitencia: la víctima paga $200
  updateBoardStatsWithAnimation({ killer, victim, type: 'kill' });
  updateUndoButton();

  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  const victimTotal = StatsManager.formatMoney(statsMap[victim.id].totalPagado);

  showActionToast(`⚔️ ${killer.name} mató a ${victim.name} (+$${PENALTY_AMOUNT} · Total: ${victimTotal})`);

  // Guardar en SQLite
  await ApiClient.addEvent(AppState.activeMatch.id, event);
}

/**
 * ACCIÓN EN 1 CLIC: Registro instantáneo de SOPLADO (+$200 de penitencia).
 */
async function recordSoplado(victimId) {
  if (!AppState.activeMatch) return;

  const victim = AppState.activeMatch.players.find(p => p.id === victimId);
  if (!victim) return;

  const event = {
    id: 'evt_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    type: 'soplado',
    killerId: null,
    victimId: victim.id,
    penaltyAmount: PENALTY_AMOUNT,
    timestamp: Date.now()
  };

  AppState.activeMatch.history.push(event);
  saveMatchToLocalStorage();

  window.soundCtrl.playSopladoAudio([30, 40, 30]); // Audio mayaaaa.m4a: el soplado paga $200
  updateBoardStatsWithAnimation({ victim, type: 'soplado' });
  updateUndoButton();

  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  const victimTotal = StatsManager.formatMoney(statsMap[victim.id].totalPagado);

  showActionToast(`💨 ${victim.name} fue soplado (+$${PENALTY_AMOUNT} · Total: ${victimTotal})`);

  // Guardar en SQLite
  await ApiClient.addEvent(AppState.activeMatch.id, event);
}

/**
 * Actualiza todos los contadores en pantalla y muestra animación flotante
 */
function updateBoardStatsWithAnimation({ killer, victim, type }) {
  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  updateTotalPotUI(statsMap);

  AppState.activeMatch.players.forEach(p => {
    const s = statsMap[p.id];
    const kEl = document.getElementById(`stat-kills-${p.id}`);
    const dEl = document.getElementById(`stat-deaths-${p.id}`);
    const sEl = document.getElementById(`stat-soplados-${p.id}`);
    const penEl = document.getElementById(`stat-penalty-${p.id}`);
    const penBar = document.getElementById(`penalty-bar-${p.id}`);

    if (kEl) kEl.textContent = s.kills;
    if (dEl) dEl.textContent = s.deaths;
    if (sEl) sEl.textContent = s.soplados;
    if (penEl) penEl.textContent = StatsManager.formatMoney(s.totalPagado);
    if (penBar) {
      penBar.classList.toggle('zero', s.totalPagado === 0);
      const labelEl = penBar.querySelector('.penalty-label');
      if (labelEl) labelEl.textContent = `💰 Pagado (${s.penitencias})`;
    }
  });

  if (type === 'kill' && killer) {
    const killerCard = document.getElementById(`player-card-${killer.id}`);
    if (killerCard) {
      spawnFloatingTag(killerCard, '+1 ⚔️', '#4ade80');
    }
  }

  if (victim) {
    const victimCard = document.getElementById(`player-card-${victim.id}`);
    if (victimCard) {
      if (type === 'soplado') {
        spawnFloatingTag(victimCard, `💨 +$${PENALTY_AMOUNT}`, '#38bdf8');
      } else {
        spawnFloatingTag(victimCard, `💀 +$${PENALTY_AMOUNT}`, '#f87171');
      }
    }
  }

  updateLastActionSummary();
}

function spawnFloatingTag(parentEl, text, color) {
  const el = document.createElement('div');
  el.className = 'floating-plus-one';
  el.style.color = color;
  el.textContent = text;
  parentEl.appendChild(el);
  setTimeout(() => el.remove(), 800);
}

function updateLastActionSummary() {
  const summaryEl = document.getElementById('last-action-summary');
  if (!summaryEl || !AppState.activeMatch) return;

  if (AppState.activeMatch.history.length === 0) {
    summaryEl.textContent = 'Partida en curso (0 eventos)';
  } else {
    const last = AppState.activeMatch.history[AppState.activeMatch.history.length - 1];
    const victim = AppState.activeMatch.players.find(p => p.id === last.victimId);
    if ((last.type || 'kill') === 'soplado') {
      if (victim) {
        summaryEl.innerHTML = `Última: 💨 <strong>${victim.name}</strong> soplado (+$${last.penaltyAmount || PENALTY_AMOUNT})`;
      }
    } else {
      const killer = AppState.activeMatch.players.find(p => p.id === last.killerId);
      if (killer && victim) {
        summaryEl.innerHTML = `Última: <strong>${killer.name}</strong> ⚔️ <strong>${victim.name}</strong> (+$${last.penaltyAmount || PENALTY_AMOUNT})`;
      }
    }
  }
}

// ==========================================================================
// 4. SISTEMA DE DESHACER (UNDO + SQLITE)
// ==========================================================================
async function undoLastAction() {
  if (!AppState.activeMatch || AppState.activeMatch.history.length === 0) return;

  const undone = AppState.activeMatch.history.pop();
  saveMatchToLocalStorage();

  window.soundCtrl.playUndo();
  renderGameBoard();
  updateUndoButton();

  hideToast();
  const victim = AppState.activeMatch.players.find(p => p.id === undone.victimId);
  if ((undone.type || 'kill') === 'soplado') {
    if (victim) showSimpleToast(`⏪ Se deshizo el soplado a ${victim.name}`);
  } else {
    const killer = AppState.activeMatch.players.find(p => p.id === undone.killerId);
    if (killer && victim) showSimpleToast(`⏪ Se deshizo la baja de ${killer.name} a ${victim.name}`);
  }

  await ApiClient.undoLastEvent(AppState.activeMatch.id);
}

async function deleteHistoryEvent(eventId) {
  if (!AppState.activeMatch) return;
  const idx = AppState.activeMatch.history.findIndex(e => e.id === eventId);
  if (idx !== -1) {
    AppState.activeMatch.history.splice(idx, 1);
    saveMatchToLocalStorage();
    window.soundCtrl.playUndo();
    renderGameBoard();
    updateUndoButton();
    renderStatsModal();
    await ApiClient.deleteEvent(AppState.activeMatch.id, eventId);
  }
}

function updateUndoButton() {
  const btnQuickUndo = document.getElementById('btn-quick-undo');
  if (!btnQuickUndo) return;

  const hasHistory = AppState.activeMatch && AppState.activeMatch.history.length > 0;
  btnQuickUndo.disabled = !hasHistory;
  btnQuickUndo.classList.toggle('disabled', !hasHistory);
}

// ==========================================================================
// 5. TOAST NOTIFICACIÓN
// ==========================================================================
function showActionToast(messageText) {
  const toast = document.getElementById('action-toast');
  const msgEl = document.getElementById('toast-message');
  const undoBtn = document.getElementById('toast-undo-btn');
  const progressEl = document.getElementById('toast-progress');

  if (!toast || !msgEl || !undoBtn) return;

  clearTimeout(AppState.toastTimeout);

  msgEl.textContent = messageText;
  undoBtn.style.display = 'inline-block';
  undoBtn.onclick = () => {
    undoLastAction();
    hideToast();
  };

  progressEl.style.animation = 'none';
  toast.offsetHeight;
  progressEl.style.animation = 'drain 5s linear forwards';

  toast.classList.remove('hidden');

  AppState.toastTimeout = setTimeout(() => {
    hideToast();
  }, 5000);
}

function showSimpleToast(messageText) {
  const toast = document.getElementById('action-toast');
  const msgEl = document.getElementById('toast-message');
  const undoBtn = document.getElementById('toast-undo-btn');

  if (!toast || !msgEl) return;

  clearTimeout(AppState.toastTimeout);
  msgEl.textContent = messageText;
  if (undoBtn) undoBtn.style.display = 'none';

  toast.classList.remove('hidden');
  AppState.toastTimeout = setTimeout(() => {
    hideToast();
  }, 2500);
}

function hideToast() {
  const toast = document.getElementById('action-toast');
  if (toast) toast.classList.add('hidden');
}

// ==========================================================================
// 6. ESTADÍSTICAS Y PODIO (STATS MODAL)
// ==========================================================================
function openStatsModal() {
  if (!AppState.activeMatch) return;
  window.soundCtrl.playTap();
  renderStatsModal();
  const modal = document.getElementById('stats-modal-backdrop');
  if (modal) modal.classList.remove('hidden');
}

function closeStatsModal() {
  const modal = document.getElementById('stats-modal-backdrop');
  if (modal) modal.classList.add('hidden');
}

function renderStatsModal() {
  if (!AppState.activeMatch) return;

  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  const leaderboard = StatsManager.getLeaderboard(statsMap);
  const awards = StatsManager.getAwards(statsMap, AppState.activeMatch.history);
  const rivalry = StatsManager.getRivalryBreakdown(statsMap);
  const totalPot = StatsManager.getTotalPot(statsMap);
  const totalKills = AppState.activeMatch.history.filter(e => (e.type || 'kill') === 'kill').length;
  const totalSoplados = AppState.activeMatch.history.filter(e => e.type === 'soplado').length;

  const badgeTotal = document.getElementById('stats-total-kills-badge');
  if (badgeTotal) {
    badgeTotal.textContent = `⚔️ ${totalKills} Bajas · 💨 ${totalSoplados} Soplos`;
  }

  const badgePot = document.getElementById('stats-total-pot-badge');
  if (badgePot) {
    badgePot.textContent = `💰 Pozo: ${StatsManager.formatMoney(totalPot)}`;
  }

  // 1. Podio / Leaderboard
  const lbContainer = document.getElementById('leaderboard-container');
  if (lbContainer) {
    lbContainer.innerHTML = '';
    const medals = ['🥇', '🥈', '🥉', '4°', '5°', '6°'];
    leaderboard.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'leaderboard-row';

      row.innerHTML = `
        <span class="rank-badge rank-${idx + 1}">${medals[idx] || (idx + 1 + '°')}</span>
        <div class="leaderboard-player-info">
          <div class="player-avatar-token" style="background-color: ${item.player.hex}; color: ${item.player.text};">
            ${item.player.name.charAt(0).toUpperCase()}
          </div>
          <div>
            <div style="font-weight: 700; color: #ffffff;">${item.player.name}</div>
            <div style="font-size: 0.72rem; color: #fde047; font-weight: 700;">
              💰 ${StatsManager.formatMoney(item.totalPagado)} <span style="color: var(--text-muted); font-weight: 500;">(${item.penitencias} pen.)</span>
            </div>
          </div>
        </div>
        <div class="leaderboard-stats">
          <div class="leaderboard-stat-col">
            <span class="leaderboard-stat-num" style="color: #4ade80;">${item.kills}</span>
            <span class="stat-label">Bajas</span>
          </div>
          <div class="leaderboard-stat-col">
            <span class="leaderboard-stat-num" style="color: #f87171;">${item.deaths}</span>
            <span class="stat-label">Muertes</span>
          </div>
          <div class="leaderboard-stat-col">
            <span class="leaderboard-stat-num" style="color: #38bdf8;">${item.soplados}</span>
            <span class="stat-label">Soplos</span>
          </div>
        </div>
      `;
      lbContainer.appendChild(row);
    });
  }

  // 2. Rivalidad (¿Quién mató a quién?)
  const rivContainer = document.getElementById('rivalry-breakdown-container');
  if (rivContainer) {
    rivContainer.innerHTML = '';
    rivalry.forEach(r => {
      const card = document.createElement('div');
      card.className = 'rivalry-player-card';
      card.style.setProperty('--player-color', r.player.hex);

      let victimsHtml = '';
      if (r.victims.length === 0) {
        victimsHtml = `<span style="font-size: 0.8rem; color: var(--text-muted); font-style: italic;">No ha comido ninguna ficha aún.</span>`;
      } else {
        victimsHtml = `
          <div class="victim-chips-list">
            ${r.victims.map(v => `
              <div class="victim-chip">
                <span class="victim-chip-color-dot" style="background-color: ${v.victim.hex || '#ffffff'};"></span>
                <span>${v.victim.name}:</span>
                <span class="victim-chip-count">${v.count}</span>
              </div>
            `).join('')}
          </div>
        `;
      }

      card.innerHTML = `
        <div class="rivalry-card-header">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="color: ${r.player.hex}; font-weight: 800;">${r.player.name}</span>
            <span class="badge" style="font-size: 0.7rem;">${r.totalKills} bajas</span>
          </div>
          <span style="font-size: 0.78rem; color: #fde047; font-weight: 700;">💰 ${StatsManager.formatMoney(r.totalPagado)}</span>
        </div>
        ${victimsHtml}
      `;
      rivContainer.appendChild(card);
    });
  }

  // 3. Premios Especiales
  const awardsContainer = document.getElementById('awards-container');
  if (awardsContainer) {
    awardsContainer.innerHTML = '';
    if (awards.length === 0) {
      awardsContainer.innerHTML = `
        <div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 0.9rem;">
          Aún no hay suficientes eventos para otorgar títulos honoríficos. ¡Sigan jugando!
        </div>
      `;
    } else {
      awards.forEach(a => {
        const aCard = document.createElement('div');
        aCard.className = 'award-card';
        aCard.innerHTML = `
          <div class="award-icon">${a.icon}</div>
          <div class="award-details">
            <div class="award-title">${a.title}</div>
            <div class="award-winner" style="color: ${a.player.hex};">
              ${a.player.name} <span style="font-size: 0.8rem; font-weight: 500; color: var(--text-muted);">(${a.highlight})</span>
            </div>
            <div class="award-desc">${a.desc}</div>
          </div>
        `;
        awardsContainer.appendChild(aCard);
      });
    }
  }

  // 4. Historial Cronológico
  const histList = document.getElementById('history-list');
  const histCount = document.getElementById('history-count');
  if (histList) {
    histList.innerHTML = '';
    if (histCount) histCount.textContent = `${AppState.activeMatch.history.length} eventos`;

    if (AppState.activeMatch.history.length === 0) {
      histList.innerHTML = `
        <div style="text-align: center; padding: 20px; color: var(--text-muted); font-size: 0.85rem;">
          No se ha registrado ninguna captura ni soplado todavía.
        </div>
      `;
    } else {
      const reversed = [...AppState.activeMatch.history].reverse();
      reversed.forEach((evt) => {
        const victim = AppState.activeMatch.players.find(p => p.id === evt.victimId);
        if (!victim) return;

        const date = new Date(evt.timestamp);
        const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const penaltyStr = StatsManager.formatMoney(evt.penaltyAmount || PENALTY_AMOUNT);

        let descHtml = '';
        if ((evt.type || 'kill') === 'soplado') {
          descHtml = `💨 <strong style="color: ${victim.hex};">${victim.name}</strong> fue soplado <span style="color: #fde047;">(+${penaltyStr})</span>`;
        } else {
          const killer = AppState.activeMatch.players.find(p => p.id === evt.killerId);
          if (!killer) return;
          descHtml = `⚔️ <strong style="color: ${killer.hex};">${killer.name}</strong> comió a <strong style="color: ${victim.hex};">${victim.name}</strong> <span style="color: #fde047;">(+${penaltyStr})</span>`;
        }

        const item = document.createElement('div');
        item.className = 'history-item';
        item.innerHTML = `
          <div style="display: flex; align-items: center;">
            <span class="history-time">${timeStr}</span>
            <span>${descHtml}</span>
          </div>
          <button class="btn-delete-history-item" title="Eliminar este evento" aria-label="Eliminar evento">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="3 6 5 6 21 6"></polyline>
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
            </svg>
          </button>
        `;

        item.querySelector('.btn-delete-history-item').addEventListener('click', () => {
          deleteHistoryEvent(evt.id);
        });

        histList.appendChild(item);
      });
    }
  }
}

function shareMatchSummary() {
  if (!AppState.activeMatch) return;
  window.soundCtrl.playTap();

  const timerText = document.getElementById('game-timer')?.textContent || '00:00';
  const statsMap = StatsManager.compute(AppState.activeMatch.players, AppState.activeMatch.history);
  const shareText = StatsManager.generateShareText(statsMap, AppState.activeMatch.history, timerText);

  if (navigator.share) {
    navigator.share({
      title: 'Resultados de Parqués',
      text: shareText
    }).catch(() => fallbackShareToWhatsApp(shareText));
  } else {
    fallbackShareToWhatsApp(shareText);
  }
}

function fallbackShareToWhatsApp(text) {
  const encoded = encodeURIComponent(text);
  window.open(`https://api.whatsapp.com/send?text=${encoded}`, '_blank');
}

// ==========================================================================
// 7. CRONÓMETRO DE PARTIDA
// ==========================================================================
function startTimer() {
  if (AppState.timerInterval) clearInterval(AppState.timerInterval);

  const timerEl = document.getElementById('game-timer');
  if (!timerEl || !AppState.activeMatch) return;

  function update() {
    const elapsedSec = Math.max(0, Math.floor((Date.now() - AppState.activeMatch.startTime) / 1000));
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;
    timerEl.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }

  update();
  AppState.timerInterval = setInterval(update, 1000);
}

function stopTimer() {
  if (AppState.timerInterval) {
    clearInterval(AppState.timerInterval);
    AppState.timerInterval = null;
  }
}

// ==========================================================================
// 8. NAVEGACIÓN Y EVENT LISTENERS
// ==========================================================================
function switchToScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(screenId);
  if (target) target.classList.add('active');

  if (screenId === 'game-screen') {
    pushGameHistoryGuard();
  }
}

function pushGameHistoryGuard() {
  if (!window.history || !window.history.pushState) return;
  if (!window.history.state || window.history.state.screen !== 'game') {
    window.history.pushState({ screen: 'game' }, '', '#juego');
  }
}

function initBackNavigationGuard() {
  // Interceptar el gesto/botón "Atrás" en celular y navegador
  window.addEventListener('popstate', () => {
    const gameScreen = document.getElementById('game-screen');
    const isInGame = gameScreen && gameScreen.classList.contains('active');
    if (!isInGame || !AppState.activeMatch) return;

    // Si hay algún modal abierto, cerrarlo primero en vez de salir de la partida
    const victimModal = document.getElementById('victim-sheet-backdrop');
    if (victimModal && !victimModal.classList.contains('hidden')) {
      closeVictimSelection();
      pushGameHistoryGuard();
      return;
    }
    const statsModal = document.getElementById('stats-modal-backdrop');
    if (statsModal && !statsModal.classList.contains('hidden')) {
      closeStatsModal();
      pushGameHistoryGuard();
      return;
    }
    const optionsModal = document.getElementById('options-modal-backdrop');
    if (optionsModal && !optionsModal.classList.contains('hidden')) {
      optionsModal.classList.add('hidden');
      pushGameHistoryGuard();
      return;
    }

    // Confirmación antes de salir de la partida activa
    const confirmExit = confirm('¿Estás seguro que quieres salir de la partida actual? (Tu progreso seguirá guardado)');
    if (!confirmExit) {
      pushGameHistoryGuard();
    } else {
      switchToScreen('setup-screen');
      checkSavedMatchLocal();
    }
  });

  // Aviso nativo del navegador si intenta cerrar o recargar la pestaña durante una partida
  window.addEventListener('beforeunload', (e) => {
    const gameScreen = document.getElementById('game-screen');
    const isInGame = gameScreen && gameScreen.classList.contains('active');
    if (isInGame && AppState.activeMatch) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function initSoundButton() {
  const btn = document.getElementById('btn-toggle-sound');
  if (!btn) return;

  function updateUI(enabled) {
    const iconOn = btn.querySelector('.icon-sound-on');
    const iconOff = btn.querySelector('.icon-sound-off');
    iconOn.classList.toggle('hidden', !enabled);
    iconOff.classList.toggle('hidden', enabled);
  }

  updateUI(window.soundCtrl.enabled);

  btn.addEventListener('click', () => {
    const isNowEnabled = window.soundCtrl.toggleSound();
    updateUI(isNowEnabled);
  });
}

function initEventListeners() {
  // Setup Screen
  document.getElementById('btn-add-player')?.addEventListener('click', addSetupPlayer);
  document.getElementById('btn-reset-setup')?.addEventListener('click', resetSetupPlayers);
  document.getElementById('btn-start-game')?.addEventListener('click', startNewGame);
  document.getElementById('btn-resume-game')?.addEventListener('click', resumeSavedGame);

  // Game Screen
  document.getElementById('btn-quick-undo')?.addEventListener('click', undoLastAction);
  document.getElementById('btn-open-stats')?.addEventListener('click', openStatsModal);

  // Bottom Sheet (Víctima)
  document.getElementById('btn-close-victim-sheet')?.addEventListener('click', closeVictimSelection);
  document.getElementById('btn-cancel-victim-sheet')?.addEventListener('click', closeVictimSelection);
  document.getElementById('victim-sheet-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'victim-sheet-backdrop') closeVictimSelection();
  });

  // Modal de Estadísticas
  document.getElementById('btn-close-stats')?.addEventListener('click', closeStatsModal);
  document.getElementById('stats-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'stats-modal-backdrop') closeStatsModal();
  });
  document.getElementById('btn-share-whatsapp')?.addEventListener('click', shareMatchSummary);
  document.getElementById('btn-end-game')?.addEventListener('click', async () => {
    if (confirm('¿Deseas dar por terminada la partida actual?')) {
      if (AppState.activeMatch) {
        await ApiClient.finishMatch(AppState.activeMatch.id);
      }
      closeStatsModal();
      openStatsModal();
      window.soundCtrl.playFanfare();
    }
  });

  // Pestañas del Modal de Estadísticas
  document.querySelectorAll('.stats-tab-btn').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      window.soundCtrl.playTap();
      document.querySelectorAll('.stats-tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.stats-tab-pane').forEach(p => p.classList.remove('active'));

      tabBtn.classList.add('active');
      const targetPane = document.getElementById(tabBtn.dataset.tab);
      if (targetPane) targetPane.classList.add('active');
    });
  });

  // Menú de Opciones
  const optionsBackdrop = document.getElementById('options-modal-backdrop');
  document.getElementById('btn-game-menu')?.addEventListener('click', () => {
    window.soundCtrl.playTap();
    if (optionsBackdrop) optionsBackdrop.classList.remove('hidden');
  });
  document.getElementById('btn-close-options')?.addEventListener('click', () => {
    if (optionsBackdrop) optionsBackdrop.classList.add('hidden');
  });

  // Acciones de Opciones
  document.getElementById('btn-edit-players')?.addEventListener('click', () => {
    if (optionsBackdrop) optionsBackdrop.classList.add('hidden');
    switchToScreen('setup-screen');
    renderSetupPlayers();
  });

  document.getElementById('btn-restart-game')?.addEventListener('click', async () => {
    if (confirm('¿Estás seguro de reiniciar todas las bajas, soplados y penitencias a cero?')) {
      if (AppState.activeMatch) {
        AppState.activeMatch.history = [];
        AppState.activeMatch.startTime = Date.now();
        saveMatchToLocalStorage();
        renderGameBoard();
        updateUndoButton();
        startTimer();
        await ApiClient.restartMatch(AppState.activeMatch.id);
      }
      if (optionsBackdrop) optionsBackdrop.classList.add('hidden');
    }
  });

  document.getElementById('btn-new-match')?.addEventListener('click', async () => {
    if (confirm('¿Deseas iniciar una partida completamente nueva?')) {
      if (AppState.activeMatch) {
        await ApiClient.finishMatch(AppState.activeMatch.id);
      }
      localStorage.removeItem('parques_active_match');
      AppState.activeMatch = null;
      stopTimer();
      if (optionsBackdrop) optionsBackdrop.classList.add('hidden');
      switchToScreen('setup-screen');
      checkSavedMatchLocal();
    }
  });
}

// Registro de Service Worker para funcionamiento offline y PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.log('Service Worker no registrado (modo local/archivo)', err);
    });
  });
}
