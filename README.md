# DeepSeek Price Watch 📡

Extensión de Chrome (Manifest V3) que te avisa cuándo la **API de DeepSeek** está en
**tarifa barata (valle)** según la hora de Pekín, pensada para usuarios en **Canarias**.

## Reglas de precios (agosto 2026)

| Tarifa | Horario (hora de Pekín, UTC+8) |
| --- | --- |
| 🔴 **Pico (cara)** | Lunes a viernes: 09:00–12:00 y 14:00–18:00 |
| 🟢 **Valle (barata)** | Cualquier otra hora, y **todo el sábado y el domingo** |

La tarifa valle cuesta la **mitad** que la pico (−50 %).

## Funciones

- **Icono en la barra de herramientas** que cambia de color:
  - 🟢 Verde: tarifa barata.
  - 🔴 Rojo: tarifa cara.
  - 🟡 Amarillo: faltan menos de 30 minutos para que empiece una hora barata.
- **Popup** con el estado actual, tu hora, la hora de Pekín, el próximo cambio de
  estado y un botón para forzar una comprobación manual.
- **Notificaciones del sistema**:
  - Al pasar de caro a barato: *"¡DeepSeek está en tarifa barata! Aprovecha para usar la API."*
  - Cuando faltan 15 minutos (configurable) para que empiece un valle: *"DeepSeek estará barato en 15 minutos. Prepárate."*
- **Página de opciones** (clic derecho sobre el icono → *Opciones*): zona horaria,
  minutos de antelación, intervalo de comprobación y activar/desactivar notificaciones.
  La configuración se guarda con `chrome.storage.sync` (persiste entre dispositivos).

## Instalación (modo desarrollador)

1. Abre `chrome://extensions` en Chrome.
2. Activa el **modo de desarrollador** (interruptor arriba a la derecha).
3. Pulsa **"Cargar descomprimida"** y selecciona esta carpeta (`deepseek-price-radar`).
4. Fija la extensión en la barra de herramientas si quieres tener el icono a la vista.

## Zona horaria y Canarias

La extensión calcula el estado **siempre con la hora de Pekín (UTC+8)** y muestra las
horas en tu zona usando zonas IANA (`Intl.DateTimeFormat`). Para Canarias elige
**Atlantic/Canary**: el horario de verano (UTC+0 en invierno, UTC+1 en verano) se
gestiona automáticamente, sin configuración manual.

## Estructura

```
manifest.json        Manifiesto MV3 (permisos, action, background, options)
pricing.js           Lógica de tarifas (compartida y 100 % JS puro)
background.js        Service worker: alarmas, icono, notificaciones
popup.html/js/css    Popup de la barra de herramientas
options.html/js/css  Página de opciones
icons/               Iconos PNG (verde/rojo/amarillo/gris × 16/32/48/128)
tools/
  generate-icons.js  Regenera los iconos PNG (sin dependencias)
  test-pricing.mjs   Pruebas de la lógica de tarifas
```

## Desarrollo

```bash
# Regenerar los iconos (círculo con el color del estado)
node tools/generate-icons.js

# Probar la lógica de tarifas (sin Chrome)
node tools/test-pricing.mjs
```

## Notas técnicas (Manifest V3)

- **Alarmas**: una periódica de comprobación (`check`), una *one-shot* en el próximo
  cambio de estado (`state-change`) para que el icono cambie a tiempo, y una *one-shot*
  N minutos antes del próximo valle (`warning`).
- **Service worker**: puede dormirse en cualquier momento; el estado persistente
  (último estado conocido y último aviso enviado) se guarda en `chrome.storage.local`.
- **Permisos**: solo `alarms`, `notifications` y `storage`. No necesita permisos de host.

## Licencia

[MIT](LICENSE)
