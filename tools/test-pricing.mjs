/**
 * tools/test-pricing.mjs — Pruebas de la lógica de tarifas de DeepSeek.
 *
 * La lógica (pricing.js) es JavaScript puro, así que puede probarse sin Chrome.
 *
 * Uso:  node tools/test-pricing.mjs
 */

import assert from 'node:assert/strict';
import {
  STATES,
  getState,
  getNextTransition,
  getNextCheapStart,
  formatBeijingTime,
  formatRelative
} from '../pricing.js';

/** Construye un instante a partir de hora local de Pekín (UTC+8). */
function bj(y, m, d, h, mi = 0, s = 0) {
  return new Date(Date.UTC(y, m - 1, d, h - 8, mi, s));
}

let passed = 0;
const failed = [];

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed.push({ name, error });
    console.log(`  ✗ ${name}`);
    console.log(`      ${error.message}`);
  }
}

/* 2026-08-28 = viernes, 08-29 = sábado, 08-30 = domingo, 08-31 = lunes. */

console.log('\ngetState — entre semana (Pekín):');
check('Viernes 08:59 → barato', () => assert.equal(getState(bj(2026, 8, 28, 8, 59)), STATES.CHEAP));
check('Viernes 09:00 → caro', () => assert.equal(getState(bj(2026, 8, 28, 9, 0)), STATES.EXPENSIVE));
check('Viernes 11:59 → caro', () => assert.equal(getState(bj(2026, 8, 28, 11, 59)), STATES.EXPENSIVE));
check('Viernes 12:00 → barato', () => assert.equal(getState(bj(2026, 8, 28, 12, 0)), STATES.CHEAP));
check('Viernes 13:59 → barato', () => assert.equal(getState(bj(2026, 8, 28, 13, 59)), STATES.CHEAP));
check('Viernes 14:00 → caro', () => assert.equal(getState(bj(2026, 8, 28, 14, 0)), STATES.EXPENSIVE));
check('Viernes 17:59 → caro', () => assert.equal(getState(bj(2026, 8, 28, 17, 59)), STATES.EXPENSIVE));
check('Viernes 18:00 → barato', () => assert.equal(getState(bj(2026, 8, 28, 18, 0)), STATES.CHEAP));
check('Viernes 23:59 → barato', () => assert.equal(getState(bj(2026, 8, 28, 23, 59)), STATES.CHEAP));

console.log('\ngetState — fines de semana (siempre baratos):');
check('Sábado 00:00 → barato', () => assert.equal(getState(bj(2026, 8, 29, 0, 0)), STATES.CHEAP));
check('Sábado 10:00 → barato', () => assert.equal(getState(bj(2026, 8, 29, 10, 0)), STATES.CHEAP));
check('Domingo 15:00 → barato', () => assert.equal(getState(bj(2026, 8, 30, 15, 0)), STATES.CHEAP));
check('Domingo 23:59 → barato', () => assert.equal(getState(bj(2026, 8, 30, 23, 59)), STATES.CHEAP));

console.log('\ngetNextTransition:');
check('Vie 17:59:30 → Vie 18:00 (barato)', () => {
  const t = getNextTransition(bj(2026, 8, 28, 17, 59, 30));
  assert.equal(t.time.getTime(), bj(2026, 8, 28, 18, 0).getTime());
  assert.equal(t.state, STATES.CHEAP);
});
check('Vie 23:00 → Lun 09:00 (caro), fin de semana sin transiciones', () => {
  const t = getNextTransition(bj(2026, 8, 28, 23, 0));
  assert.equal(t.time.getTime(), bj(2026, 8, 31, 9, 0).getTime());
  assert.equal(t.state, STATES.EXPENSIVE);
});
check('Dom 23:30 → Lun 09:00 (caro)', () => {
  const t = getNextTransition(bj(2026, 8, 30, 23, 30));
  assert.equal(t.time.getTime(), bj(2026, 8, 31, 9, 0).getTime());
  assert.equal(t.state, STATES.EXPENSIVE);
});
check('Vie 18:00 → Lun 09:00 (caso peor: 63 h)', () => {
  const t = getNextTransition(bj(2026, 8, 28, 18, 0));
  assert.equal(t.time.getTime(), bj(2026, 8, 31, 9, 0).getTime());
  assert.equal(t.state, STATES.EXPENSIVE);
});
check('Lun 11:00 → Lun 12:00 (barato)', () => {
  const t = getNextTransition(bj(2026, 8, 31, 11, 0));
  assert.equal(t.time.getTime(), bj(2026, 8, 31, 12, 0).getTime());
  assert.equal(t.state, STATES.CHEAP);
});
check('Lun 13:00 → Lun 14:00 (caro)', () => {
  const t = getNextTransition(bj(2026, 8, 31, 13, 0));
  assert.equal(t.time.getTime(), bj(2026, 8, 31, 14, 0).getTime());
  assert.equal(t.state, STATES.EXPENSIVE);
});

console.log('\ngetNextCheapStart:');
check('Lun 11:50 → Lun 12:00', () => {
  assert.equal(getNextCheapStart(bj(2026, 8, 31, 11, 50)).getTime(), bj(2026, 8, 31, 12, 0).getTime());
});
check('Vie 17:59:30 → Vie 18:00', () => {
  assert.equal(getNextCheapStart(bj(2026, 8, 28, 17, 59, 30)).getTime(), bj(2026, 8, 28, 18, 0).getTime());
});
check('Lun 12:30 (ya barato) → Lun 18:00', () => {
  assert.equal(getNextCheapStart(bj(2026, 8, 31, 12, 30)).getTime(), bj(2026, 8, 31, 18, 0).getTime());
});
check('Vie 18:00 (ya barato) → Lun 12:00 (tras el fin de semana)', () => {
  assert.equal(getNextCheapStart(bj(2026, 8, 28, 18, 0)).getTime(), bj(2026, 8, 31, 12, 0).getTime());
});
check('Sáb 00:30 (ya barato) → Lun 12:00', () => {
  assert.equal(getNextCheapStart(bj(2026, 8, 29, 0, 30)).getTime(), bj(2026, 8, 31, 12, 0).getTime());
});

console.log('\nFormato:');
check('formatBeijingTime → "14:30:15"', () => {
  assert.equal(formatBeijingTime(bj(2026, 8, 28, 14, 30, 15)), '14:30:15');
});
check('formatRelative → "en 12 min"', () => {
  assert.equal(formatRelative(new Date(0), new Date(12 * 60000)), 'en 12 min');
});
check('formatRelative → "en 3 h"', () => {
  assert.equal(formatRelative(new Date(0), new Date(3 * 3600 * 1000)), 'en 3 h');
});

console.log(`\nResultado: ${passed} pruebas superadas, ${failed.length} fallos.`);
if (failed.length > 0) {
  console.log('Pruebas fallidas:');
  for (const { name, error } of failed) console.log(`  - ${name}: ${error.message}`);
  process.exit(1);
}
