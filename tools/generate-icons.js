/**
 * tools/generate-icons.js — Genera los iconos PNG de la extensión.
 *
 * Uso:  node tools/generate-icons.js
 *
 * Crea en /icons un icono por color (estado) y tamaño:
 *   - icon16.png / icon32.png / icon48.png / icon128.png        (gris: estado desconocido)
 *   - icon16-green.png … icon128-green.png                      (verde: valle / barato)
 *   - icon16-red.png … icon128-red.png                          (rojo: pico / caro)
 *   - icon16-yellow.png … icon128-yellow.png                    (amarillo: valle próximo < 30 min)
 *
 * No requiere dependencias: escribe el PNG a mano usando zlib (deflate) y CRC-32.
 */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ICONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'icons');

/** Colores de estado (RGB). */
const COLORS = {
  default: [107, 114, 128], // gris (#6b7280) — sin estado conocido
  green: [34, 197, 94],     // verde (#22c55e) — valle / barato
  red: [239, 68, 68],       // rojo (#ef4444) — pico / caro
  yellow: [250, 204, 21]    // amarillo (#facc15) — valle próximo
};

const SIZES = [16, 32, 48, 128];

/* --- Tabla CRC-32 (IEEE) --- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Un chunk PNG: longitud + tipo + datos + CRC. */
function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

/** Codifica un PNG (RGBA, 8 bits por canal) a partir de un buffer plano. */
function encodePng(width, height, rgba) {
  // Cada fila de escaneo empieza con un byte de filtro (0 = None).
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // profundidad de bits
  ihdr[9] = 6; // tipo de color: RGBA
  // bytes 10..12: compresión, filtro e interlace = 0

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * Dibuja el icono: un círculo con el color del estado y un punto blanco central
 * (estética de "radar de precios"). El antialias se aproxima por cobertura de
 * píxel, calculando la distancia de cada píxel al centro.
 */
function drawIcon(size, [r, g, b]) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const center = (size - 1) / 2;
  const rOuter = size * 0.46; // radio del círculo exterior
  const rInner = size * 0.20; // radio del punto blanco central

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dist = Math.hypot(x - center, y - center);
      const aOuter = clamp01(rOuter + 0.5 - dist); // cobertura del círculo exterior
      const aInner = clamp01(rInner + 0.5 - dist); // cobertura del punto blanco
      const i = (y * size + x) * 4;

      // Mezcla el punto blanco sobre el color base.
      rgba[i] = r * (1 - aInner) + 255 * aInner;
      rgba[i + 1] = g * (1 - aInner) + 255 * aInner;
      rgba[i + 2] = b * (1 - aInner) + 255 * aInner;
      rgba[i + 3] = aOuter * 255;
    }
  }
  return rgba;
}

/* --- Generación --- */

mkdirSync(ICONS_DIR, { recursive: true });

for (const size of SIZES) {
  for (const [name, rgb] of Object.entries(COLORS)) {
    const suffix = name === 'default' ? '' : `-${name}`;
    const file = path.join(ICONS_DIR, `icon${size}${suffix}.png`);
    writeFileSync(file, encodePng(size, size, drawIcon(size, rgb)));
    console.log(`Generado: ${path.relative(process.cwd(), file)}`);
  }
}

console.log('Iconos generados correctamente.');
