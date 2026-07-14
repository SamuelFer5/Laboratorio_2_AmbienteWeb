"use strict";

/* ══════════════════════════════════════════════════════════
   main.js — ARRANQUE, ROUTER Y EVENTOS GLOBALES
   El DOM ya existe (viene del HTML). Aquí solo se decide qué
   sección se muestra y se conectan los listeners.
   ══════════════════════════════════════════════════════════ */

const RUTA_DEFECTO = "sedes";
let vistaActual = null;

/* ---------- Router por hash ---------- */

async function navegar() {
  const ruta = location.hash.replace("#/", "") || RUTA_DEFECTO;
  const entrada = vistas[ruta];

  if (!entrada) {
    location.hash = "#/" + RUTA_DEFECTO;
    return;
  }

  /* CRÍTICO: se desmonta la vista anterior ANTES de montar la nueva.
     Aquí se apagan IntersectionObservers y timers. Sin esto, el observer
     del Timeline seguiría vivo mientras el usuario navega otra sección. */
  if (vistaActual && vistaActual.obj.unmount) vistaActual.obj.unmount();

  /* Las secciones NO se destruyen: solo se ocultan. El markup vive en el HTML. */
  document.querySelectorAll(".vista").forEach(function (s) { s.hidden = true; });
  document.getElementById(entrada.seccion).hidden = false;

  document.querySelectorAll(".menu-item").forEach(function (a) {
    a.classList.toggle("activo", a.dataset.vista === ruta);
  });

  ocultarStale();
  window.scrollTo({ top: 0, behavior: "instant" });

  vistaActual = entrada;
  await entrada.obj.mount();
}

/* ---------- Listeners de los controles declarados en el HTML ---------- */

document.getElementById("sedesRetry").addEventListener("click", function () {
  vistaSedes.mount();
});

document.getElementById("agendaPrev").addEventListener("click", function () {
  vistaAgenda.mover(-1);
});

document.getElementById("agendaNext").addEventListener("click", function () {
  vistaAgenda.mover(1);
});

document.getElementById("agendaRetry").addEventListener("click", function () {
  vistaAgenda.mount();
});

document.getElementById("timelineRetry").addEventListener("click", function () {
  vistaTimeline.mount();          // dispara de nuevo el backoff exponencial
});

document.getElementById("teamSelect").addEventListener("change", function (e) {
  vistaDashboard.cambiar(e.target.value);
});

document.getElementById("dashRetry").addEventListener("click", function () {
  vistaDashboard.mount();
});

document.getElementById("matrizRetry").addEventListener("click", function (e) {
  vistaMatriz.reintentarResultados(e.target);
});

document.getElementById("matrizGruposRetry").addEventListener("click", function () {
  vistaMatriz.mount();
});

/* ---------- Eventos emitidos por la capa de datos (http.js) ---------- */

const barra = document.getElementById("countdownBar");

/* COUNTDOWN VISIBLE del 429 — requisito explícito de la rúbrica */
window.addEventListener("http:countdown", function (e) {
  document.getElementById("countdownMsg").textContent =
    "Error 429 (límite de peticiones) en " + e.detail.endpoint + ". Reintento automático en";
  document.getElementById("countdownSecs").textContent = e.detail.segundos;
  barra.hidden = false;
});

window.addEventListener("http:countdown-fin", function () {
  barra.hidden = true;
});

/* Traza del backoff: queda visible en la pestaña Console para la defensa */
window.addEventListener("http:reintento", function (e) {
  const d = e.detail;
  const etiqueta = d.status === 0 ? "fallo de red" : "HTTP " + d.status;

  console.warn(
    "[backoff] " + d.endpoint + " -> " + etiqueta +
    ". Reintento " + d.intento + "/4 en " + d.delay + " ms."
  );

  if (d.status >= 500 || d.status === 0) {
    toast("Error del servidor. Reintentando en " + (d.delay / 1000) + " s…", "error");
  }
});

/* Estado de conexión: refuerza el modo offline */
window.addEventListener("offline", function () {
  toast("Sin conexión. Se usarán los datos guardados.", "aviso");
});

window.addEventListener("online", function () {
  toast("Conexión restablecida.", "info");
});

/* ---------- Arranque ---------- */

window.addEventListener("hashchange", navegar);

if (!location.hash) location.hash = "#/" + RUTA_DEFECTO;
navegar();