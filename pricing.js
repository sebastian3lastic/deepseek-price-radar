/**
 * pricing.js — Módulo compartido con la lógica de tarifas de DeepSeek.
 *
 * Reglas de precios (vigentes desde agosto de 2026):
 *  - Horas PICO (caras):    09:00–12:00 y 14:00–18:00, hora de Pekín (UTC+8).
 *  - Horas VALLE (baratas): cualquier otra hora, y TODO el sábado y el domingo.
 *  - La tarifa valle cuesta la mitad que la tarifa pico (−50 %).
 *
 * Pekín no aplica horario de verano, por lo que se usa un desplazamiento fijo
 * de +8 h respecto a UTC. Para la zona horaria del usuario se usan zonas IANA
 * (p. ej. "Atlantic/Canary"), que gestionan el horario de verano de Canarias
 * (UTC+0 en invierno y UTC+1 en verano) de forma automática.
 *
 * Este módulo es 100 % JavaScript puro (sin APIs de Chrome), por lo que la
 * lógica puede probarse con Node (ver tools/test-pricing.mjs).
 */

export const STATES = Object.freeze({
  CHEAP: 'cheap',        // tarifa valle (barata)
  EXPENSIVE: 'expensive' // tarifa pico (cara)
});

export const STATE_LABELS = Object.freeze({
  [STATES.CHEAP]: 'Barato',
  [STATES.EXPENSIVE]: 'Caro'
});

/** Desplazamiento de Pekín respecto a UTC, en milisegundos (UTC+8). */
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Días de la semana (getUTCDay) que son siempre baratos: 0 = domingo, 6 = sábado. */
const WEEKEND_DAYS = [0, 6];

/**
 * Rangos pico en minutos desde medianoche, en hora local de Pekín.
 * El extremo superior es exclusivo: 09:00–11:59 y 14:00–17:59.
 */
const PEAK_RANGES = [
  { start: 9 * 60, end: 12 * 60 },
  { start: 14 * 60, end: 18 * 60 }
];

/** Ventana (ms) para considerar que un valle está "próximo" (icono amarillo). */
export const UPCOMING_WINDOW_MS = 30 * 60 * 1000;

/**
 * Devuelve un objeto Date desplazado a la hora de Pekín.
 * Sus campos se leen con getUTC*() para obtener la hora local de Pekín sin
 * depender de la zona horaria del sistema ni de bases de datos IANA.
 */
export function getBeijingDate(date) {
  return new Date(date.getTime() + BEIJING_OFFSET_MS);
}

/**
 * Devuelve el estado (barato/caro) de DeepSeek en el instante dado.
 * La decisión se toma SIEMPRE con la hora local de Pekín.
 */
export function getState(date) {
  const bj = getBeijingDate(date);
  const weekday = bj.getUTCDay(); // 0 = domingo … 6 = sábado (en hora de Pekín)
  const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes();

  // Los fines de semana (sábado y domingo) son baratos todo el día.
  if (WEEKEND_DAYS.includes(weekday)) return STATES.CHEAP;

  // Entre semana: pico solo dentro de los rangos definidos.
  for (const range of PEAK_RANGES) {
    if (minutes >= range.start && minutes < range.end) return STATES.EXPENSIVE;
  }
  return STATES.CHEAP;
}

/**
 * Devuelve { time, state } con el próximo instante (Date) en que el estado
 * cambia respecto al instante dado, o null si no se encuentra.
 *
 * Se escanea minuto a minuto. El caso peor es el viernes a las 18:00 (Pekín),
 * cuando el siguiente cambio es el lunes a las 09:00: 63 horas. Por eso el
 * límite es de 72 h, suficiente para cubrir el salto del fin de semana
 * (que no tiene transiciones entre sábado y domingo, ambos baratos).
 */
export function getNextTransition(date) {
  const currentState = getState(date);
  const MAX_LOOKAHEAD_MIN = 72 * 60;

  // Los cambios de estado siempre ocurren en el minuto :00 de hora de Pekín.
  // Empezamos a escanear en el siguiente minuto completo (redondeando hacia
  // arriba) para no arrastrar los segundos del instante actual y que el
  // resultado sea exacto al minuto.
  const firstCandidate = Math.ceil(date.getTime() / 60000) * 60000;

  for (let i = 0; i <= MAX_LOOKAHEAD_MIN; i += 1) {
    const candidate = new Date(firstCandidate + i * 60 * 1000);
    const candidateState = getState(candidate);
    if (candidateState !== currentState) {
      return { time: candidate, state: candidateState };
    }
  }
  return null;
}

/**
 * Devuelve el próximo instante (Date) en que COMIENZA un periodo barato.
 * - Si ya estamos en valle, es el inicio del valle siguiente al próximo pico.
 * - Si estamos en pico, es el propio próximo cambio de estado (que será a valle).
 */
export function getNextCheapStart(date) {
  if (getState(date) === STATES.CHEAP) {
    const nextPeak = getNextTransition(date);            // fin del valle actual
    if (!nextPeak) return null;
    const nextValley = getNextTransition(nextPeak.time); // fin del pico siguiente
    return nextValley ? nextValley.time : null;
  }

  const nextTransition = getNextTransition(date);        // el siguiente cambio es a valle
  return nextTransition ? nextTransition.time : null;
}

/* ---------------------------------------------------------------------------
 * Utilidades de formato de fecha/hora con zonas IANA
 * ------------------------------------------------------------------------ */

/**
 * Resuelve la zona horaria efectiva: "auto" usa la detectada por el sistema.
 * Cualquier otro valor se devuelve tal cual (debe ser una zona IANA válida).
 */
export function getEffectiveTimeZone(timeZoneSetting) {
  if (!timeZoneSetting || timeZoneSetting === 'auto') {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  }
  return timeZoneSetting;
}

/** Comprueba si una cadena es una zona horaria IANA válida. */
export function isValidTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format();
    return true;
  } catch {
    return false;
  }
}

/**
 * Formatea un instante con la zona horaria indicada y opciones de Intl.
 * Si la zona no es válida, cae a UTC para no romper la interfaz.
 */
export function formatDateTime(date, timeZone, options = {}) {
  const safeZone = isValidTimeZone(timeZone) ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('es-ES', {
    timeZone: safeZone,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23', // evita el "24:xx" de algunos formatos de 24 h
    ...options
  });
  return fmt.format(date);
}

/** Formatea un instante como "HH:MM[:SS]" en la zona indicada. */
export function formatTime(date, timeZone, withSeconds = true) {
  return formatDateTime(date, timeZone, {
    weekday: undefined,
    year: undefined,
    month: undefined,
    day: undefined,
    hour: '2-digit',
    minute: '2-digit',
    second: withSeconds ? '2-digit' : undefined
  });
}

/** Formatea la hora local de Pekín ("HH:MM[:SS]") a partir del instante dado. */
export function formatBeijingTime(date, withSeconds = true) {
  const bj = getBeijingDate(date);
  const pad = (n) => String(n).padStart(2, '0');
  const base = `${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}`;
  return withSeconds ? `${base}:${pad(bj.getUTCSeconds())}` : base;
}

/**
 * Devuelve una descripción relativa en español ("en 12 min", "hace 3 h"…).
 * fromDate → toDate (en el futuro normalmente).
 */
export function formatRelative(fromDate, toDate) {
  const diffMs = toDate.getTime() - fromDate.getTime();
  const abs = Math.abs(diffMs);
  const sign = diffMs < 0 ? 'hace ' : 'en ';

  const minutes = Math.round(abs / 60000);
  if (minutes < 1) return 'ahora mismo';
  if (minutes < 60) return `${sign}${minutes} min`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${sign}${hours} h`;

  const days = Math.round(hours / 24);
  return `${sign}${days} día${days > 1 ? 's' : ''}`;
}
