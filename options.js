/**
 * options.js — Lógica de la página de opciones.
 *
 * Lee y guarda la configuración en chrome.storage.sync (persiste entre
 * dispositivos con la misma cuenta de Chrome) y avisa al service worker para
 * que reprograme las alarmas cuando cambie algo.
 */

import {
  STATES,
  STATE_LABELS,
  getState,
  getNextTransition,
  getEffectiveTimeZone,
  isValidTimeZone,
  formatTime,
  formatBeijingTime,
  formatRelative
} from './pricing.js';

/** Zonas horarias sugeridas en el desplegable (incluye Canarias). */
const TIMEZONE_OPTIONS = [
  { value: 'auto', label: 'Automática (detectar la del sistema)' },
  { value: 'Atlantic/Canary', label: 'Canarias (Atlantic/Canary)' },
  { value: 'Europe/Madrid', label: 'Península (Europe/Madrid)' },
  { value: 'Europe/London', label: 'Reino Unido (Europe/London)' },
  { value: 'Europe/Lisbon', label: 'Portugal (Europe/Lisbon)' },
  { value: 'Europe/Paris', label: 'Francia (Europe/Paris)' },
  { value: 'Europe/Berlin', label: 'Alemania (Europe/Berlin)' },
  { value: 'UTC', label: 'UTC (hora universal)' },
  { value: 'America/New_York', label: 'EE. UU. Este (America/New_York)' },
  { value: 'America/Los_Angeles', label: 'EE. UU. Pacífico (America/Los_Angeles)' },
  { value: 'America/Mexico_City', label: 'México (America/Mexico_City)' },
  { value: 'America/Bogota', label: 'Colombia (America/Bogota)' },
  { value: 'America/Lima', label: 'Perú (America/Lima)' },
  { value: 'America/Santiago', label: 'Chile (America/Santiago)' },
  { value: 'America/Argentina/Buenos_Aires', label: 'Argentina (America/Argentina/Buenos_Aires)' },
  { value: 'Asia/Shanghai', label: 'China (Asia/Shanghai)' },
  { value: 'Asia/Tokyo', label: 'Japón (Asia/Tokyo)' },
  { value: 'Australia/Sydney', label: 'Australia (Australia/Sydney)' }
];

const DEFAULT_SETTINGS = Object.freeze({
  timezone: 'auto',
  advanceMinutes: 15,
  checkInterval: 5,
  notificationsEnabled: true
});

const els = {
  form: document.getElementById('options-form'),
  timezone: document.getElementById('timezone'),
  timezoneCustom: document.getElementById('timezone-custom'),
  tzSuggestions: document.getElementById('tz-suggestions'),
  tzResolved: document.getElementById('tz-resolved'),
  advanceMinutes: document.getElementById('advance-minutes'),
  checkInterval: document.getElementById('check-interval'),
  notificationsEnabled: document.getElementById('notifications-enabled'),
  restore: document.getElementById('restore'),
  saveStatus: document.getElementById('save-status'),
  previewLocal: document.getElementById('preview-local'),
  previewBeijing: document.getElementById('preview-beijing'),
  previewState: document.getElementById('preview-state'),
  previewNext: document.getElementById('preview-next')
};

const CUSTOM_TZ_VALUE = '__custom__';

/** Rellena el desplegable y las sugerencias del campo personalizado. */
function buildTimezoneControls() {
  for (const opt of TIMEZONE_OPTIONS) {
    const option = document.createElement('option');
    option.value = opt.value;
    option.textContent = opt.label;
    els.timezone.appendChild(option);
  }

  const custom = document.createElement('option');
  custom.value = CUSTOM_TZ_VALUE;
  custom.textContent = 'Otra… (escríbela abajo)';
  els.timezone.appendChild(custom);

  for (const opt of TIMEZONE_OPTIONS) {
    if (opt.value === 'auto') continue;
    const suggestion = document.createElement('option');
    suggestion.value = opt.value;
    els.tzSuggestions.appendChild(suggestion);
  }
}

/* ---------------------------------------------------------------------------
 * Lectura del formulario
 * ------------------------------------------------------------------------ */

/** Lee y valida los valores del formulario. Lanza Error si algo es inválido. */
function getFormValue() {
  let timezone;
  if (els.timezone.value === CUSTOM_TZ_VALUE) {
    timezone = els.timezoneCustom.value.trim();
    if (!timezone) throw new Error('Escribe una zona horaria en el campo "Otra…".');
    if (!isValidTimeZone(timezone)) {
      throw new Error(`Zona horaria no válida: "${timezone}". Prueba con un nombre IANA, p. ej. "Atlantic/Canary".`);
    }
  } else {
    timezone = els.timezone.value;
  }

  const advanceMinutes = clampInt(els.advanceMinutes.value, DEFAULT_SETTINGS.advanceMinutes, 0, 120);
  const checkInterval = clampInt(els.checkInterval.value, DEFAULT_SETTINGS.checkInterval, 1, 60);

  return {
    timezone,
    advanceMinutes,
    checkInterval,
    notificationsEnabled: els.notificationsEnabled.checked
  };
}

/** Convierte a entero, aplica límites y cae al valor por defecto si es NaN. */
function clampInt(raw, fallback, min, max) {
  const n = parseInt(raw, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* ---------------------------------------------------------------------------
 * Guardado / carga
 * ------------------------------------------------------------------------ */

async function loadSettings() {
  const settings = await chrome.storage.sync.get(DEFAULT_SETTINGS);

  const known = TIMEZONE_OPTIONS.some((opt) => opt.value === settings.timezone);
  els.timezone.value = known ? settings.timezone : CUSTOM_TZ_VALUE;
  if (!known) {
    els.timezoneCustom.value = settings.timezone;
    els.timezoneCustom.classList.remove('hidden');
  }

  els.advanceMinutes.value = settings.advanceMinutes;
  els.checkInterval.value = settings.checkInterval;
  els.notificationsEnabled.checked = settings.notificationsEnabled;

  updatePreview();
}

async function saveSettings(values) {
  await chrome.storage.sync.set(values);
  // El service worker reprograma alarmas e icono con la nueva configuración.
  await chrome.runtime.sendMessage({ type: 'SETTINGS_UPDATED' });
}

function showStatus(text, kind) {
  els.saveStatus.textContent = text;
  els.saveStatus.className = `save-status ${kind}`;
  clearTimeout(showStatus._timer);
  showStatus._timer = setTimeout(() => {
    els.saveStatus.textContent = '';
    els.saveStatus.className = 'save-status';
  }, 2500);
}

/* ---------------------------------------------------------------------------
 * Vista previa en vivo
 * ------------------------------------------------------------------------ */

/** Recalcula la vista previa con los valores actuales del formulario. */
function updatePreview() {
  const now = new Date();

  let tz;
  try {
    tz = getEffectiveTimeZone(getFormValue().timezone);
  } catch {
    tz = getEffectiveTimeZone('auto'); // zona inválida a medias: mostramos la del sistema
  }

  els.previewLocal.textContent = formatTime(now, tz);
  els.previewBeijing.textContent = formatBeijingTime(now);

  const state = getState(now);
  els.previewState.textContent = `Ahora mismo: ${STATE_LABELS[state]}.`;
  els.previewState.className = `state ${state}`;

  const next = getNextTransition(now);
  els.previewNext.textContent = next
    ? `Próximo cambio: ${formatBeijingTime(next.time, false)} (Pekín) · ${formatRelative(now, next.time)}`
    : '';

  updateResolvedTz(tz);
}

/** Muestra la zona horaria efectiva bajo el desplegable. */
function updateResolvedTz(tz) {
  const isAuto = els.timezone.value === 'auto';
  els.tzResolved.textContent = isAuto
    ? `Zona detectada automáticamente: ${tz}`
    : `Zona efectiva: ${tz}`;
}

/* ---------------------------------------------------------------------------
 * Eventos
 * ------------------------------------------------------------------------ */

els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await saveSettings(getFormValue());
    showStatus('Guardado ✓', 'ok');
  } catch (error) {
    showStatus(error.message, 'error');
  }
});

els.restore.addEventListener('click', async () => {
  els.timezone.value = 'auto';
  els.timezoneCustom.value = '';
  els.timezoneCustom.classList.add('hidden');
  els.advanceMinutes.value = DEFAULT_SETTINGS.advanceMinutes;
  els.checkInterval.value = DEFAULT_SETTINGS.checkInterval;
  els.notificationsEnabled.checked = DEFAULT_SETTINGS.notificationsEnabled;
  updatePreview();
  await saveSettings(getFormValue());
  showStatus('Valores por defecto restaurados ✓', 'ok');
});

els.timezone.addEventListener('change', () => {
  const isCustom = els.timezone.value === CUSTOM_TZ_VALUE;
  els.timezoneCustom.classList.toggle('hidden', !isCustom);
  if (isCustom) els.timezoneCustom.focus();
  updatePreview();
});

// La vista previa se actualiza con cualquier cambio del formulario.
els.form.addEventListener('input', updatePreview);

// Relojes en vivo
setInterval(updatePreview, 1000);

buildTimezoneControls();
loadSettings();
