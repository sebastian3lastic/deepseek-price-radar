/**
 * popup.js — Lógica del popup.
 *
 * Pide el estado al service worker (fuente única de verdad), muestra los
 * relojes en vivo (zona del usuario y Pekín) y permite forzar una comprobación
 * manual. La lógica de tarifas se reutiliza del módulo compartido pricing.js.
 */

import {
  STATES,
  STATE_LABELS,
  UPCOMING_WINDOW_MS,
  getEffectiveTimeZone,
  formatTime,
  formatBeijingTime,
  formatDateTime,
  formatRelative
} from './pricing.js';

/** Cada 30 s se reconsulta el estado (por si cambia con el popup abierto). */
const REFRESH_STATUS_MS = 30 * 1000;

const els = {
  statusPill: document.getElementById('status-pill'),
  stateLabel: document.getElementById('state-label'),
  localTime: document.getElementById('local-time'),
  localTz: document.getElementById('local-tz'),
  beijingTime: document.getElementById('beijing-time'),
  nextChange: document.getElementById('next-change'),
  nextValley: document.getElementById('next-valley'),
  checkNow: document.getElementById('check-now'),
  openOptions: document.getElementById('open-options')
};

let status = null; // último snapshot recibido del service worker
let tz = 'UTC';    // zona horaria efectiva del usuario

/** Pide el estado actual al service worker y repinta la interfaz. */
async function refreshStatus() {
  try {
    status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    tz = getEffectiveTimeZone(status.settings.timezone);
    render();
  } catch {
    els.stateLabel.textContent = 'Error al conectar con el service worker';
  }
}

/** Actualiza todos los elementos del popup según el último estado recibido. */
function render() {
  if (!status) return;

  const now = new Date();
  const state = status.state;
  const nextTransition = status.nextTransition ? new Date(status.nextTransition) : null;
  const nextTransitionState = status.nextTransitionState;
  const nextCheapStart = status.nextCheapStart ? new Date(status.nextCheapStart) : null;

  // Estado mostrado: Barato / Próximo barato (< 30 min) / Caro
  let pillClass = 'expensive';
  let pillText = STATE_LABELS[STATES.EXPENSIVE];
  if (state === STATES.CHEAP) {
    pillClass = 'cheap';
    pillText = STATE_LABELS[STATES.CHEAP];
  } else if (nextCheapStart && nextCheapStart.getTime() - now.getTime() <= UPCOMING_WINDOW_MS) {
    pillClass = 'upcoming';
    pillText = 'Próximo barato';
  }

  els.statusPill.className = `pill ${pillClass}`;
  els.statusPill.textContent = pillText;
  els.stateLabel.textContent = pillText;

  // Próximo cambio de estado (fecha larga, sin segundos)
  if (nextTransition) {
    const changeLabel = nextTransitionState === STATES.CHEAP
      ? 'Comienza la tarifa barata'
      : 'Comienza la tarifa pico';
    els.nextChange.textContent = `${changeLabel} · ${formatCompact(nextTransition, tz)} (${formatRelative(now, nextTransition)})`;
  } else {
    els.nextChange.textContent = '—';
  }

  // Próximo inicio de valle
  els.nextValley.textContent = nextCheapStart
    ? `${formatCompact(nextCheapStart, tz)} (${formatRelative(now, nextCheapStart)})`
    : '—';

  // Zona horaria efectiva (para que el usuario sepa con qué se calcula)
  els.localTz.textContent = `Zona: ${tz}`;

  updateClocks(now);
}

/** Formato compacto de fecha/hora ("lun 31 ago, 12:00"). */
function formatCompact(date, timeZone) {
  return formatDateTime(date, timeZone, {
    weekday: 'short',
    year: undefined,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: undefined
  });
}

/** Actualiza los dos relojes (se llama cada segundo). */
function updateClocks(now) {
  els.localTime.textContent = formatTime(now, tz);
  els.beijingTime.textContent = formatBeijingTime(now);
}

// Relojes en vivo
setInterval(() => updateClocks(new Date()), 1000);

// El estado puede cambiar mientras el popup está abierto: se reconsulta.
setInterval(refreshStatus, REFRESH_STATUS_MS);

// Comprobación manual (fuerza al service worker a recalcular y notificar si toca)
els.checkNow.addEventListener('click', async () => {
  els.checkNow.disabled = true;
  els.checkNow.textContent = 'Comprobando…';
  try {
    status = await chrome.runtime.sendMessage({ type: 'FORCE_CHECK' });
    tz = getEffectiveTimeZone(status.settings.timezone);
    render();
  } finally {
    els.checkNow.disabled = false;
    els.checkNow.textContent = '↻ Comprobar ahora';
  }
});

els.openOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());

// Carga inicial
refreshStatus();
