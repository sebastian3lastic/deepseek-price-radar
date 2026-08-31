/**
 * background.js — Service worker de la extensión (Manifest V3).
 *
 * Responsabilidades:
 *  - Calcular el estado actual de la tarifa (barato/caro) con la lógica compartida.
 *  - Actualizar el icono de la barra de herramientas según el estado.
 *  - Gestionar las alarmas (comprobación periódica, cambio de estado y aviso).
 *  - Mostrar notificaciones del sistema en los eventos clave.
 *  - Responder a los mensajes del popup (estado y comprobación manual).
 *
 * Nota sobre MV3: el service worker puede "dormirse" en cualquier momento, por
 * lo que el estado que debe persistir (último estado conocido, último aviso
 * enviado) se guarda en chrome.storage.local y no solo en memoria.
 */

import {
  STATES,
  STATE_LABELS,
  UPCOMING_WINDOW_MS,
  getState,
  getNextTransition,
  getNextCheapStart,
  getEffectiveTimeZone,
  formatBeijingTime,
  formatTime
} from './pricing.js';

/** Valores por defecto de la configuración (chrome.storage.sync). */
const DEFAULT_SETTINGS = Object.freeze({
  timezone: 'auto',           // 'auto' o una zona IANA, p. ej. 'Atlantic/Canary'
  advanceMinutes: 15,         // minutos de antelación para el aviso de valle
  checkInterval: 5,           // intervalo de comprobación periódica (minutos)
  notificationsEnabled: true  // activar/desactivar notificaciones del sistema
});

/** Nombres de las alarmas. */
const ALARMS = Object.freeze({
  CHECK: 'check',               // comprobación periódica
  STATE_CHANGE: 'state-change', // se dispara justo en el próximo cambio de estado
  WARNING: 'warning'            // se dispara N minutos antes de que empiece el valle
});

/** Las alarmas one-shot de Chrome requieren un retraso mínimo de 1 minuto. */
const MIN_ONE_SHOT_DELAY_MS = 60 * 1000;

/** Iconos por estado (16/32/48/128 px, generados con tools/generate-icons.js). */
const ICON_VARIANTS = Object.freeze({
  [STATES.CHEAP]: {
    16: 'icons/icon16-green.png',
    32: 'icons/icon32-green.png',
    48: 'icons/icon48-green.png',
    128: 'icons/icon128-green.png'
  },
  [STATES.EXPENSIVE]: {
    16: 'icons/icon16-red.png',
    32: 'icons/icon32-red.png',
    48: 'icons/icon48-red.png',
    128: 'icons/icon128-red.png'
  },
  upcoming: { // faltan < 30 minutos para que empiece el valle
    16: 'icons/icon16-yellow.png',
    32: 'icons/icon32-yellow.png',
    48: 'icons/icon48-yellow.png',
    128: 'icons/icon128-yellow.png'
  },
  unknown: { // estado aún sin calcular
    16: 'icons/icon16.png',
    32: 'icons/icon32.png',
    48: 'icons/icon48.png',
    128: 'icons/icon128.png'
  }
});

/** Lee la configuración combinada con los valores por defecto. */
async function getSettings() {
  return chrome.storage.sync.get(DEFAULT_SETTINGS);
}

/* ---------------------------------------------------------------------------
 * Comprobación principal
 * ------------------------------------------------------------------------ */

/**
 * Calcula el estado actual, actualiza el icono, lanza las notificaciones
 * oportunas y reprograma las alarmas. Es el corazón de la extensión y se
 * ejecuta ante cualquier alarma, al arrancar el navegador y al instalar.
 */
async function runCheck() {
  const settings = await getSettings();
  const now = new Date();
  const tz = getEffectiveTimeZone(settings.timezone);

  const state = getState(now);
  const nextTransition = getNextTransition(now);
  const nextCheapStart = getNextCheapStart(now);

  await updateIcon(state, nextCheapStart, now, tz);

  if (settings.notificationsEnabled) {
    await notifyOnValleyStart(state);
    await notifyOnUpcomingValley(state, nextCheapStart, settings.advanceMinutes);
  }

  await scheduleAlarms(settings, nextTransition, nextCheapStart);
}

/**
 * Actualiza el icono y el tooltip de la barra de herramientas:
 *  - Verde:     tarifa barata (valle).
 *  - Rojo:      tarifa cara (pico).
 *  - Amarillo:  faltan menos de 30 minutos para que empiece un valle.
 */
async function updateIcon(state, nextCheapStart, now, tz) {
  let variant = ICON_VARIANTS.unknown;
  if (state === STATES.CHEAP) {
    variant = ICON_VARIANTS[STATES.CHEAP];
  } else if (nextCheapStart && nextCheapStart.getTime() - now.getTime() <= UPCOMING_WINDOW_MS) {
    variant = ICON_VARIANTS.upcoming;
  } else {
    variant = ICON_VARIANTS[STATES.EXPENSIVE];
  }

  await chrome.action.setIcon({ path: variant });
  await chrome.action.setTitle({
    title: `DeepSeek Price Watch · ${STATE_LABELS[state]} · Pekín ${formatBeijingTime(now)} · Tu zona ${formatTime(now, tz, false)}`
  });
}

/* ---------------------------------------------------------------------------
 * Notificaciones
 * ------------------------------------------------------------------------ */

/** Muestra (o reemplaza) una notificación del sistema. */
async function notify(id, title, message) {
  await chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title,
    message,
    priority: 2
  });
}

/**
 * Notifica cuando el estado cambia de "caro" a "barato".
 * El último estado conocido se guarda en storage.local porque el service
 * worker puede reiniciarse y perdería el estado que solo estuviera en memoria.
 */
async function notifyOnValleyStart(state) {
  const { lastState } = await chrome.storage.local.get('lastState');

  if (lastState === STATES.EXPENSIVE && state === STATES.CHEAP) {
    await notify(
      'valley-started',
      '¡Tarifa barata activada! 🎉',
      '¡DeepSeek está en tarifa barata! Aprovecha para usar la API.'
    );
  }

  await chrome.storage.local.set({ lastState: state });
}

/**
 * Notifica cuando faltan N minutos (por defecto 15) para que empiece un valle,
 * pero solo si estamos en periodo caro. La deduplicación por "inicio avisado"
 * (timestamp del inicio de valle) evita notificaciones repetidas.
 */
async function notifyOnUpcomingValley(state, nextCheapStart, advanceMinutes) {
  if (state !== STATES.EXPENSIVE || !nextCheapStart) return;

  const msUntilValley = nextCheapStart.getTime() - Date.now();
  if (msUntilValley > advanceMinutes * 60 * 1000) return;

  const { lastWarnedStart } = await chrome.storage.local.get('lastWarnedStart');
  if (lastWarnedStart === nextCheapStart.getTime()) return;

  const minutesLeft = Math.max(1, Math.ceil(msUntilValley / 60000));
  await notify(
    'valley-coming',
    'La tarifa barata está cerca ⏰',
    `DeepSeek estará barato en ${minutesLeft} minutos. Prepárate.`
  );
  await chrome.storage.local.set({ lastWarnedStart: nextCheapStart.getTime() });
}

/* ---------------------------------------------------------------------------
 * Alarmas
 * ------------------------------------------------------------------------ */

/**
 * Programa las tres alarmas:
 *  1. CHECK:         comprobación periódica (intervalo configurable).
 *  2. STATE_CHANGE:  one-shot justo en el próximo cambio de estado, para que
 *                    el icono cambie a tiempo aunque el intervalo sea largo.
 *  3. WARNING:       one-shot N minutos antes del próximo inicio de valle.
 */
async function scheduleAlarms(settings, nextTransition, nextCheapStart) {
  // 1) Comprobación periódica: solo se recrea si cambió el intervalo.
  //    Recrearla en cada comprobación reiniciaría su cuenta atrás.
  const existingCheck = await chrome.alarms.get(ALARMS.CHECK);
  const { checkIntervalApplied } = await chrome.storage.local.get('checkIntervalApplied');
  if (!existingCheck || checkIntervalApplied !== settings.checkInterval) {
    await chrome.alarms.create(ALARMS.CHECK, { periodInMinutes: settings.checkInterval });
    await chrome.storage.local.set({ checkIntervalApplied: settings.checkInterval });
  }

  // 2) Cambio de estado (se recrea en cada comprobación con el mismo "when").
  if (nextTransition) {
    await chrome.alarms.create(ALARMS.STATE_CHANGE, { when: nextTransition.time.getTime() });
  }

  // 3) Aviso de valle (solo si el momento de avisar está a ≥ 1 minuto; si está
  //    más cerca, la comprobación periódica se encargará de lanzar el aviso).
  if (nextCheapStart) {
    const warnAt = nextCheapStart.getTime() - settings.advanceMinutes * 60 * 1000;
    if (warnAt - Date.now() >= MIN_ONE_SHOT_DELAY_MS) {
      await chrome.alarms.create(ALARMS.WARNING, { when: warnAt });
    } else {
      await chrome.alarms.clear(ALARMS.WARNING);
    }
  }
}

/* ---------------------------------------------------------------------------
 * Estado para el popup
 * ------------------------------------------------------------------------ */

/** Devuelve un snapshot completo del estado para el popup (fuente de verdad). */
async function buildStatus() {
  const settings = await getSettings();
  const now = new Date();
  const state = getState(now);
  const nextTransition = getNextTransition(now);
  const nextCheapStart = getNextCheapStart(now);

  return {
    now: now.getTime(),
    state,
    nextTransition: nextTransition ? nextTransition.time.getTime() : null,
    nextTransitionState: nextTransition ? nextTransition.state : null,
    nextCheapStart: nextCheapStart ? nextCheapStart.getTime() : null,
    settings
  };
}

/* ---------------------------------------------------------------------------
 * Ciclo de vida y eventos
 * ------------------------------------------------------------------------ */

/** Inicialización: limpia alarmas previas y hace una comprobación inmediata. */
async function initialize() {
  await chrome.alarms.clearAll();
  await chrome.storage.local.remove('checkIntervalApplied');
  await runCheck();
}

chrome.runtime.onInstalled.addListener(() => {
  initialize();
});

chrome.runtime.onStartup.addListener(() => {
  initialize();
});

/** Cualquier alarma dispara una comprobación completa (recalcula y reprograma). */
chrome.alarms.onAlarm.addListener(() => {
  runCheck();
});

/** Mensajes del popup y de la página de opciones. */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message) return;

    if (message.type === 'GET_STATUS') {
      sendResponse(await buildStatus());
    } else if (message.type === 'FORCE_CHECK') {
      await runCheck(); // comprobación manual (también lanza notificaciones si tocan)
      sendResponse(await buildStatus());
    } else if (message.type === 'SETTINGS_UPDATED') {
      await runCheck(); // reprograma las alarmas con la nueva configuración
      sendResponse({ ok: true });
    }
  })();

  return true; // respuesta asíncrona
});
