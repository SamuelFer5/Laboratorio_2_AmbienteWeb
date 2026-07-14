"use strict";

/* ══════════════════════════════════════════════════════════
   http.js — CAPA DE DATOS
   Única responsabilidad: hablar con la API worldcup26.ir.
   Este archivo NUNCA toca el DOM: solo devuelve datos y emite
   eventos. Toda la presentación vive en views.js / main.js.
   ══════════════════════════════════════════════════════════ */

/* ---------- Configuración ---------- */

const BASE = "https://worldcup26.ir";     // los endpoints /get/* son públicos
const MAX_REINTENTOS = 4;                 // => esperas de 1s, 2s, 4s y 8s
const DELAY_INICIAL = 1000;
const PREFIJO_CACHE = "wc26:";

/* Simulador de errores para la demostración en DevTools.
   index.html?force=500  ->  provoca backoff exponencial
   index.html?force=429  ->  provoca el countdown visible
   Sin el parámetro, la app apunta a la API real. */
const FORZAR = new URLSearchParams(location.search).get("force");

function urlDe(endpoint) {
  if (FORZAR) return "https://httpstat.us/" + FORZAR + "?e=" + encodeURIComponent(endpoint);
  return BASE + endpoint;
}

/* ---------- Error HTTP propio ---------- */

class HttpError extends Error {
  constructor(status, endpoint, cuerpo) {
    super("HTTP " + status + " en " + endpoint);
    this.name = "HttpError";
    this.status = status;
    this.endpoint = endpoint;
    this.cuerpo = cuerpo;
  }
}

/* ---------- Caché en localStorage (modo offline) ---------- */

function leerCache(endpoint) {
  try {
    const crudo = localStorage.getItem(PREFIJO_CACHE + endpoint);
    if (!crudo) return null;
    return JSON.parse(crudo);            // { data, guardadoEn }
  } catch (err) {
    return null;                         // JSON corrupto: se descarta
  }
}

function guardarCache(endpoint, data) {
  try {
    localStorage.setItem(
      PREFIJO_CACHE + endpoint,
      JSON.stringify({ data: data, guardadoEn: Date.now() })
    );
  } catch (err) {
    /* Cuota llena o navegación privada: no es motivo para romper la app */
  }
}

/* ---------- Esperas ---------- */

function esperar(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

/* Espera del 429 con COUNTDOWN VISIBLE.
   No pinta nada: emite un evento por segundo y main.js lo muestra. */
async function esperarConCountdown(ms, endpoint) {
  let restante = Math.ceil(ms / 1000);
  while (restante > 0) {
    window.dispatchEvent(new CustomEvent("http:countdown", {
      detail: { segundos: restante, endpoint: endpoint }
    }));
    await esperar(1000);
    restante--;
  }
  window.dispatchEvent(new CustomEvent("http:countdown-fin"));
}

/* ══════════════════════════════════════════════════════════
   NÚCLEO: request con backoff exponencial + fallback a caché
   Devuelve SIEMPRE: { data, stale, guardadoEn }
     stale === true  -> los datos vienen de localStorage, no de la red
   Lanza error SOLO si falló la red y tampoco existe copia cacheada.
   ══════════════════════════════════════════════════════════ */

async function request(endpoint) {
  let delay = DELAY_INICIAL;

  for (let intento = 0; intento <= MAX_REINTENTOS; intento++) {
    try {
      const res = await fetch(urlDe(endpoint));

      /* fetch NO lanza excepción ante 4xx/5xx: hay que mirar el status. */

      if (res.status === 429 || res.status >= 500) {
        if (intento === MAX_REINTENTOS) {
          throw new HttpError(res.status, endpoint, await res.text());
        }

        window.dispatchEvent(new CustomEvent("http:reintento", {
          detail: { status: res.status, intento: intento + 1, delay: delay, endpoint: endpoint }
        }));

        if (res.status === 429) await esperarConCountdown(delay, endpoint);
        else await esperar(delay);

        delay = delay * 2;              // 1s -> 2s -> 4s -> 8s
        continue;
      }

      /* 4xx (400, 404...): respuesta definitiva. Reintentar no sirve de nada. */
      if (!res.ok) {
        throw new HttpError(res.status, endpoint, await res.text());
      }

      const data = await res.json();
      guardarCache(endpoint, data);
      return { data: data, stale: false, guardadoEn: Date.now() };

    } catch (err) {
      const ultimo = intento === MAX_REINTENTOS;
      const esFalloDeRed = err instanceof TypeError;   // fetch rechazado: sin red / CORS

      if (esFalloDeRed && !ultimo) {
        window.dispatchEvent(new CustomEvent("http:reintento", {
          detail: { status: 0, intento: intento + 1, delay: delay, endpoint: endpoint }
        }));
        await esperar(delay);
        delay = delay * 2;
        continue;
      }

      /* Se agotaron los reintentos -> MODO OFFLINE */
      const cache = leerCache(endpoint);
      if (cache) {
        console.warn("[cache] " + endpoint + " servido desde localStorage.", err);
        return { data: cache.data, stale: true, guardadoEn: cache.guardadoEn };
      }

      throw err;   // sin red y sin caché: la vista muestra su estado de error
    }
  }
}

/* ══════════════════════════════════════════════════════════
   ENDPOINTS + DESENVOLTURA
   La API envuelve las colecciones: { teams: [...] }, { games: [...] }.
   Se desenvuelve aquí para que las vistas siempre reciban un array.
   ══════════════════════════════════════════════════════════ */

function desenvolver(data, clave) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[clave])) return data[clave];
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

const api = {

  async teams() {
    const r = await request("/get/teams");
    return { lista: desenvolver(r.data, "teams"), stale: r.stale, guardadoEn: r.guardadoEn };
  },

  async games() {
    const r = await request("/get/games");
    return { lista: desenvolver(r.data, "games"), stale: r.stale, guardadoEn: r.guardadoEn };
  },

  async stadiums() {
    const r = await request("/get/stadiums");
    return { lista: desenvolver(r.data, "stadiums"), stale: r.stale, guardadoEn: r.guardadoEn };
  },

  async groups() {
    const r = await request("/get/groups");
    return { lista: desenvolver(r.data, "groups"), stale: r.stale, guardadoEn: r.guardadoEn };
  }
};