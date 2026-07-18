"use strict";

/* ══════════════════════════════════════════════════════════
   views.js — CAPA DE PRESENTACIÓN
   Única responsabilidad: rellenar el DOM que ya existe en el HTML.
   Este archivo NUNCA llama a fetch: usa el objeto `api` de http.js.
   El markup no se inventa aquí: se clona de los <template>.
   ══════════════════════════════════════════════════════════ */

/* ---------- Selectores: el HTML manda, el JS lo busca ---------- */

const $ = function (id) { return document.getElementById(id); };
const tpl = function (id) { return $(id).content.firstElementChild; };

const staleBanner = $("staleBanner");
const staleMsg    = $("staleMsg");
const toastsBox   = $("toasts");

/* ---------- Helpers de UI ---------- */

function toast(mensaje, tipo) {
  const nodo = tpl("tplToast").cloneNode(true);
  nodo.classList.add("toast-" + (tipo || "info"));
  nodo.textContent = mensaje;
  toastsBox.appendChild(nodo);
  setTimeout(function () { nodo.remove(); }, 5000);
}

function mostrarStale(guardadoEn) {
  const min = Math.round((Date.now() - guardadoEn) / 60000);
  staleMsg.textContent =
    "Mostrando la última copia guardada en localStorage (hace " + min + " min). La API no respondió.";
  staleBanner.hidden = false;
}

function ocultarStale() { staleBanner.hidden = true; }

/* Alterna visibilidad de bloques declarados en el HTML */
function ver(id, visible) { $(id).hidden = !visible; }

/* ---------- Normalización de datos de la API ---------- */

/* local_date llega como "06/11/2026 13:00"  (MM/DD/YYYY HH:mm).
   NO es ISO 8601, así que se parsea explícitamente en vez de
   confiar en el comportamiento del motor con new Date(string). */
function parseFecha(txt) {
  if (!txt) return null;
  const m = String(txt).match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  return new Date(+m[3], +m[1] - 1, +m[2], +m[4], +m[5]);
}

const diaDe = function (txt) { return String(txt || "").slice(0, 10); };   // "06/11/2026"

function fmtFecha(txt) {
  const d = parseFecha(txt);
  if (!d) return "Fecha por definir";
  return d.toLocaleDateString("es-CR", { weekday: "short", day: "2-digit", month: "short" }) +
         " · " + d.toLocaleTimeString("es-CR", { hour: "2-digit", minute: "2-digit" });
}

/* finished llega como STRING "TRUE"/"FALSE", no como booleano. */
const jugado = function (g) { return String(g.finished).toUpperCase() === "TRUE"; };

/* Índice id -> equipo, para cruzar contra /get/teams */
function indexar(teams) {
  const m = new Map();
  teams.forEach(function (t) { m.set(String(t.id), t); });
  return m;
}

function nombreEquipo(mapa, id, respaldo) {
  const t = mapa.get(String(id));
  if (t && t.name_en) return t.name_en;
  if (respaldo) return respaldo;                 // los games ya traen *_team_name_en
  return "Por definir";
}

/* La letra del grupo puede venir bajo distintos nombres de campo.
   Se prueban los candidatos conocidos y, como último recurso, se
   deriva desde el primer equipo (en /get/teams cada team trae `groups`). */
function letraGrupo(gr, mapa) {
  const directo = gr.group || gr.group_name || gr.name || gr.letter || gr.group_letter;
  if (directo) return directo;

  const primero = (gr.teams || [])[0];
  if (primero && mapa) {
    const t = mapa.get(String(primero.team_id));
    if (t && t.groups) return t.groups;          // p. ej. "A"
  }
  return "?";
}

/* Clona <template id="tplPartido"> y lo rellena. */
function tarjetaPartido(g, mapa) {
  const nodo = tpl("tplPartido").cloneNode(true);

  nodo.querySelector(".partido-fecha").textContent = fmtFecha(g.local_date);
  nodo.querySelector(".equipo.local").textContent  = nombreEquipo(mapa, g.home_team_id, g.home_team_name_en || g.home_team_label);
  nodo.querySelector(".equipo.visita").textContent = nombreEquipo(mapa, g.away_team_id, g.away_team_name_en || g.away_team_label);

  const marcador = nodo.querySelector(".marcador");
  if (jugado(g)) {
    marcador.textContent = g.home_score + " - " + g.away_score;
    marcador.classList.add("jugado");
  } else {
    marcador.textContent = "vs";
  }

  nodo.querySelector(".partido-meta").textContent =
    "Grupo " + (g.group || "-") + " · Partido #" + g.id;

  return nodo;
}

/* ══════════════════════════════════════════════════════════
   VISTA 2.1 — TOUR VIRTUAL DE SEDES
   DOM avanzado: scrollIntoView + estado visual de sede activa.
   Reto: si /get/games falla, los botones SIGUEN clicables.
   ══════════════════════════════════════════════════════════ */

const vistaSedes = {
  animando: false,
  timer: null,
  sedes: [],
  partidos: [],
  mapaEquipos: new Map(),
  partidosOk: true,

  async mount() {
    ver("sedesSkeleton", true);
    ver("sedesGrid", false);
    ver("sedesError", false);
    ver("panelSede", false);
    $("sedesGrid").innerHTML = "";

    /* --- Recurso 1: las sedes. Sin esto no hay vista. --- */
    try {
      const r = await api.stadiums();
      this.sedes = r.lista;
      if (r.stale) mostrarStale(r.guardadoEn);
    } catch (err) {
      ver("sedesSkeleton", false);
      ver("sedesError", true);
      console.error("[sedes] fallo definitivo:", err);
      return;
    }

    /* --- Recurso 2: partidos + equipos. Su fallo NO tumba las sedes. --- */
    this.partidosOk = true;
    try {
      const rg = await api.games();
      const rt = await api.teams();
      this.partidos = rg.lista;
      this.mapaEquipos = indexar(rt.lista);
      if (rg.stale || rt.stale) mostrarStale(rg.guardadoEn || rt.guardadoEn);
    } catch (err) {
      this.partidosOk = false;      // <-- ESTE es el Reto de Resiliencia 2.1
      console.error("[sedes] partidos no disponibles:", err);
      toast("Partidos no disponibles. Podés seguir navegando las sedes.", "aviso");
    }

    /* --- Pintado: se clona el template, no se escribe HTML a mano --- */
    const grid = $("sedesGrid");
    const self = this;

    this.sedes.forEach(function (s) {
      const btn = tpl("tplSede").cloneNode(true);
      btn.dataset.id = s.id;
      btn.querySelector(".sede-nombre").textContent = s.name_en || "Estadio";
      btn.querySelector(".sede-ciudad").textContent = s.city_en || "";
      btn.querySelector(".sede-cap").textContent = s.capacity ? (Number(s.capacity).toLocaleString("es-CR") + " asientos") : "";
      btn.addEventListener("click", function () { self.seleccionar(s, btn); });
      grid.appendChild(btn);
    });

    ver("sedesSkeleton", false);
    ver("sedesGrid", true);
  },

  seleccionar(sede, btn) {
    /* Guard de clics repetidos: si hay un scroll en curso, se ignora el clic.
       Sin esto, dos clics seguidos dejan dos sedes marcadas como activas. */
    if (this.animando) return;
    this.animando = true;

    const anterior = document.querySelector(".sede-btn.activa");
    if (anterior) anterior.classList.remove("activa");
    btn.classList.add("activa");

    const lista = $("panelSedeLista");
    lista.innerHTML = "";
    $("panelSedeTitulo").textContent = sede.name_en || "Sede";
    $("panelSedeSub").textContent = (sede.city_en || "") + (sede.country_en ? " · " + sede.country_en : "");
    ver("panelSede", true);

    if (!this.partidosOk) {
      ver("panelSedeError", true);
      ver("panelSedeVacio", false);
    } else {
      ver("panelSedeError", false);
      const suyos = this.partidos.filter(function (g) {
        return String(g.stadium_id) === String(sede.id);
      });
      ver("panelSedeVacio", suyos.length === 0);

      const self = this;
      suyos.forEach(function (g) { lista.appendChild(tarjetaPartido(g, self.mapaEquipos)); });
    }

    $("panelSede").scrollIntoView({ behavior: "smooth", block: "start" });

    const self2 = this;
    this.timer = setTimeout(function () { self2.animando = false; }, 700);
  },

  unmount() {
    clearTimeout(this.timer);
    this.animando = false;
  }
};

/* ══════════════════════════════════════════════════════════
   VISTA 2.2 — AGENDA SIMULTÁNEA
   DOM avanzado: layout dividido en columnas (CSS Grid).
   Reto: al cambiar de fecha, nunca pantalla en blanco -> skeletons.
   ══════════════════════════════════════════════════════════ */

const vistaAgenda = {
  fechas: [],
  porDia: new Map(),
  mapaEquipos: new Map(),
  i: 0,
  timer: null,
  listo: false,

  async mount() {
    ver("agendaSkeleton", true);
    ver("agendaColumnas", false);
    ver("agendaError", false);

    try {
      const rg = await api.games();
      const rt = await api.teams();
      if (rg.stale || rt.stale) mostrarStale(rg.guardadoEn || rt.guardadoEn);

      this.mapaEquipos = indexar(rt.lista);

      /* Agrupación por clave = día (los partidos traen hora, se recorta) */
      this.porDia = new Map();
      const self = this;
      rg.lista.forEach(function (g) {
        const dia = diaDe(g.local_date);
        if (!dia) return;
        if (!self.porDia.has(dia)) self.porDia.set(dia, []);
        self.porDia.get(dia).push(g);
      });

      /* Solo los días con 2 o más partidos: eso es "simultáneo" */
      this.fechas = Array.from(this.porDia.keys())
        .filter(function (d) { return self.porDia.get(d).length >= 2; })
        .sort(function (a, b) { return parseFecha(a + " 00:00") - parseFecha(b + " 00:00"); });

      if (this.fechas.length === 0) {
        ver("agendaSkeleton", false);
        ver("agendaError", true);
        return;
      }

      this.i = 0;
      this.listo = true;
      this.pintar();

    } catch (err) {
      ver("agendaSkeleton", false);
      ver("agendaError", true);
      console.error("[agenda] fallo definitivo:", err);
    }
  },

  mover(delta) {
    if (!this.listo) return;

    /* Skeleton en CADA cambio de fecha: nunca una pantalla en blanco */
    ver("agendaColumnas", false);
    ver("agendaSkeleton", true);

    this.i = Math.min(Math.max(this.i + delta, 0), this.fechas.length - 1);

    const self = this;
    clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.pintar(); }, 200);
  },

  pintar() {
    const dia = this.fechas[this.i];
    $("agendaFecha").textContent = fmtFecha(dia + " 00:00").split(" · ")[0];
    $("agendaPrev").disabled = this.i === 0;
    $("agendaNext").disabled = this.i === this.fechas.length - 1;

    const cont = $("agendaColumnas");
    cont.innerHTML = "";

    const self = this;
    this.porDia.get(dia).forEach(function (g, idx) {
      const col = tpl("tplColumna").cloneNode(true);
      col.querySelector(".columna-titulo").textContent = "Partido " + (idx + 1);
      col.querySelector(".columna-cuerpo").appendChild(tarjetaPartido(g, self.mapaEquipos));
      cont.appendChild(col);
    });

    ver("agendaSkeleton", false);
    ver("agendaColumnas", true);
  },

  unmount() { clearTimeout(this.timer); }
};

/* ══════════════════════════════════════════════════════════
   VISTA 2.3 — TIMELINE INFINITO
   DOM avanzado: IntersectionObserver sobre un centinela.
   Reto: si la petición inicial falla -> error + reintento manual.
   Al recuperar, la inserción arranca sin duplicar partidos.
   ══════════════════════════════════════════════════════════ */

const vistaTimeline = {
  observer: null,
  partidos: [],
  mapaEquipos: new Map(),
  insertados: 0,        // cursor: garantiza que ningún partido se repita
  BLOQUE: 10,

  async mount() {
    this.desconectar();
    this.insertados = 0;               // reset del cursor en cada intento
    $("timelineLista").innerHTML = "";

    ver("timelineSkeleton", true);
    ver("timelineLista", false);
    ver("centinela", false);
    ver("timelineError", false);

    try {
      const rg = await api.games();    // UNA sola llamada: los 104 partidos
      const rt = await api.teams();
      if (rg.stale || rt.stale) mostrarStale(rg.guardadoEn || rt.guardadoEn);

      this.mapaEquipos = indexar(rt.lista);
      this.partidos = rg.lista.slice().sort(function (a, b) {
        const da = parseFecha(a.local_date);
        const db = parseFecha(b.local_date);
        return (da ? da.getTime() : 0) - (db ? db.getTime() : 0);
      });

      ver("timelineSkeleton", false);
      ver("timelineLista", true);
      ver("centinela", true);

      this.insertarBloque();
      this.observar();

    } catch (err) {
      /* El observer NO puede quedarse esperando indefinidamente */
      this.desconectar();
      ver("timelineSkeleton", false);
      ver("centinela", false);
      ver("timelineError", true);
      console.error("[timeline] fallo definitivo:", err);
    }
  },

  insertarBloque() {
    const lista = $("timelineLista");
    const trozo = this.partidos.slice(this.insertados, this.insertados + this.BLOQUE);

    const self = this;
    trozo.forEach(function (g) { lista.appendChild(tarjetaPartido(g, self.mapaEquipos)); });
    this.insertados += trozo.length;

    const cent = $("centinela");
    if (this.insertados >= this.partidos.length) {
      cent.textContent = "Fin del calendario — " + this.insertados + " partidos.";
      this.desconectar();          // se apaga: ya no hay nada que observar
    } else {
      cent.textContent = "Cargando más… (" + this.insertados + " / " + this.partidos.length + ")";
    }
  },

  observar() {
    const self = this;
    this.observer = new IntersectionObserver(function (entradas) {
      if (entradas[0].isIntersecting) self.insertarBloque();
    }, { rootMargin: "150px" });

    this.observer.observe($("centinela"));
  },

  desconectar() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  },

  /* CRÍTICO: al salir de la vista el observer se apaga. Si no, seguiría
     disparando callbacks sobre nodos que ya no están visibles. */
  unmount() { this.desconectar(); }
};

/* ══════════════════════════════════════════════════════════
   VISTA 2.4 — DASHBOARD DEL FANÁTICO
   DOM avanzado: tematización con variables CSS + localStorage.
   Reto: el favorito sobrevive al refresco. Si la API no responde,
   se muestra el último estado cacheado, nunca un dashboard vacío.
   ══════════════════════════════════════════════════════════ */

const CLAVE_FAV = "wc26:favorito";

/* Acento determinista derivado del código FIFA del equipo. */
function acentoDe(txt) {
  let h = 0;
  const s = String(txt || "");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return "hsl(" + h + " 58% 46%)";
}

const vistaDashboard = {
  equipos: [],
  mapaEquipos: new Map(),
  partidos: [],
  grupos: [],

  async mount() {
    ver("dashSkeleton", true);
    ver("dashError", false);
    ver("teamInfo", false);
    ver("dashEyebrow", false);
    $("dashPartidos").innerHTML = "";

    try {
      const rt  = await api.teams();
      const rg  = await api.games();
      const rgr = await api.groups();
      if (rt.stale || rg.stale || rgr.stale) mostrarStale(rt.guardadoEn || rg.guardadoEn);

      this.equipos = rt.lista;
      this.mapaEquipos = indexar(rt.lista);
      this.partidos = rg.lista;
      this.grupos = rgr.lista;

      /* Selector poblado desde /get/teams, ordenado alfabéticamente */
      const sel = $("teamSelect");
      sel.innerHTML = "";

      const opt0 = document.createElement("option");
      opt0.value = "";
      opt0.textContent = "— Seleccioná un equipo (" + this.equipos.length + ") —";
      sel.appendChild(opt0);

      this.equipos
        .slice()
        .sort(function (a, b) { return String(a.name_en).localeCompare(String(b.name_en)); })
        .forEach(function (t) {
          const o = document.createElement("option");
          o.value = String(t.id);
          o.textContent = t.name_en;
          sel.appendChild(o);
        });

      sel.disabled = false;
      ver("dashSkeleton", false);

      /* Persistencia: el favorito sobrevive a un refresco completo */
      const guardado = localStorage.getItem(CLAVE_FAV);
      if (guardado && this.mapaEquipos.has(String(guardado))) {
        sel.value = guardado;
        this.pintar(guardado);
      } else {
        ver("dashVacio", true);
      }

    } catch (err) {
      ver("dashSkeleton", false);
      ver("dashError", true);
      console.error("[dashboard] fallo definitivo:", err);
    }
  },

  cambiar(id) {
    localStorage.setItem(CLAVE_FAV, id);
    this.pintar(id);
  },

  pintar(id) {
    if (!id) {
      ver("teamInfo", false);
      ver("dashEyebrow", false);
      ver("dashVacio", true);
      $("dashPartidos").innerHTML = "";
      return;
    }

    const equipo = this.mapaEquipos.get(String(id));
    if (!equipo) return;

    /* Tematización dinámica: se repinta la variable CSS --acento.
       Todo lo que la usa (menú, bordes, marcadores) cambia de golpe. */
    document.documentElement.style.setProperty("--acento", acentoDe(equipo.fifa_code || equipo.name_en));

    ver("dashVacio", false);
    ver("teamInfo", true);

    $("teamFlagImg").src = equipo.flag || "";
    $("teamFlagImg").alt = "Bandera de " + equipo.name_en;
    $("teamName").textContent = equipo.name_en;
    $("teamCode").textContent = equipo.fifa_code || "";

    /* Cruce contra /get/groups: la estructura es
       { group: "A", teams: [ { team_id, pts, gf, ga } ] } */
    let fila = null;
    let letra = equipo.groups || "-";      // respaldo: el equipo ya trae su grupo

    const self = this;
    this.grupos.forEach(function (gr) {
      const dentro = (gr.teams || []).filter(function (t) {
        return String(t.team_id) === String(id);
      });
      if (dentro.length > 0) {
        fila = dentro[0];
        letra = letraGrupo(gr, self.mapaEquipos);
      }
    });

    $("statPts").textContent   = fila ? fila.pts : "—";
    $("statGf").textContent    = fila ? fila.gf : "—";
    $("statGa").textContent    = fila ? fila.ga : "—";
    $("statGrupo").textContent = letra;

    /* Filtrado exclusivo de sus partidos */
    const suyos = this.partidos.filter(function (g) {
      return String(g.home_team_id) === String(id) || String(g.away_team_id) === String(id);
    });

    const cont = $("dashPartidos");
    cont.innerHTML = "";
    suyos.forEach(function (g) { cont.appendChild(tarjetaPartido(g, self.mapaEquipos)); });

    $("dashCount").textContent = suyos.length;
    ver("dashEyebrow", true);
  },

  unmount() {
    /* El acento vuelve al valor por defecto al salir de la vista */
    document.documentElement.style.removeProperty("--acento");
  }
};

/* ══════════════════════════════════════════════════════════
   VISTA 2.5 — MATRIZ DE ENFRENTAMIENTOS
   DOM avanzado: cuadrícula 4x4 cruzando 3 recursos.
   Reto: si /get/games falla, la matriz SE DIBUJA IGUAL, con todas
   las celdas en "Pendiente". Al recuperar, solo se actualizan las
   celdas afectadas: la matriz NO se reconstruye desde cero.
   ══════════════════════════════════════════════════════════ */

const vistaMatriz = {
  celdas: new Map(),      // "localId-visitaId" -> <td>

  async mount() {
    this.celdas = new Map();
    $("matrizCont").innerHTML = "";
    ver("matrizSkeleton", true);
    ver("matrizCont", false);
    ver("matrizError", false);
    ver("matrizRetryBox", false);

    /* --- Paso 1: grupos + equipos. Sin esto no existe la matriz. --- */
    let grupos, mapa;
    try {
      const rgr = await api.groups();
      const rt = await api.teams();
      if (rgr.stale || rt.stale) mostrarStale(rgr.guardadoEn || rt.guardadoEn);
      grupos = rgr.lista;
      mapa = indexar(rt.lista);
    } catch (err) {
      ver("matrizSkeleton", false);
      ver("matrizError", true);
      console.error("[matriz] grupos no disponibles:", err);
      return;
    }

    /* --- Paso 2: la matriz se dibuja YA, completa, en "Pendiente". --- */
    const cont = $("matrizCont");
    const self = this;

    grupos
      .slice()
      .sort(function (a, b) {
        return String(letraGrupo(a, mapa)).localeCompare(String(letraGrupo(b, mapa)));
      })
      .forEach(function (gr) { cont.appendChild(self.tabla(gr, mapa)); });

    ver("matrizSkeleton", false);
    ver("matrizCont", true);

    /* --- Paso 3: los resultados son OPCIONALES. La matriz ya existe. --- */
    try {
      const rg = await api.games();
      this.actualizarCeldas(rg.lista);            // update quirúrgico
      if (rg.stale) toast("Resultados servidos desde caché local.", "aviso");
    } catch (err) {
      console.error("[matriz] resultados no disponibles:", err);
      ver("matrizRetryBox", true);                // <-- Reto de Resiliencia 2.5
    }
  },

  tabla(gr, mapa) {
    const bloque = tpl("tplGrupo").cloneNode(true);
    bloque.querySelector(".grupo-titulo").textContent = "Grupo " + letraGrupo(gr, mapa);

    const ids = (gr.teams || []).map(function (t) { return String(t.team_id); });

    /* Encabezado: los 4 equipos como columnas */
    const head = bloque.querySelector(".matriz-head");
    ids.forEach(function (id) {
      const th = document.createElement("th");
      th.textContent = nombreEquipo(mapa, id);
      head.appendChild(th);
    });

    /* Cuerpo: los mismos 4 equipos como filas */
    const body = bloque.querySelector(".matriz-body");
    const self = this;

    ids.forEach(function (idFila) {
      const tr = document.createElement("tr");

      const th = document.createElement("th");
      th.textContent = nombreEquipo(mapa, idFila);
      tr.appendChild(th);

      ids.forEach(function (idCol) {
        const td = document.createElement("td");

        if (idFila === idCol) {
          td.className = "diagonal";              // equipo contra sí mismo
          td.textContent = "—";
        } else {
          td.className = "pendiente";
          td.textContent = "Pendiente";
          /* Referencia guardada: permite actualizar SOLO esta celda */
          self.celdas.set(idFila + "-" + idCol, td);
        }

        tr.appendChild(td);
      });

      body.appendChild(tr);
    });

    return bloque;
  },

  actualizarCeldas(games) {
    const self = this;
    let tocadas = 0;

    games.forEach(function (g) {
      if (!jugado(g)) return;                    // finished === "TRUE"

      const local = String(g.home_team_id);
      const visita = String(g.away_team_id);

      /* Celda directa: fila = local, columna = visita -> marcador tal cual */
      const tdDir = self.celdas.get(local + "-" + visita);
      if (tdDir) {
        tdDir.className = "jugado";
        tdDir.textContent = g.home_score + " - " + g.away_score;
        tocadas++;
      }

      /* Celda simétrica: fila = visita, columna = local -> marcador INVERTIDO.
         Un partido llena las DOS celdas del enfrentamiento; sin esto, media
         matriz quedaba en "Pendiente" para siempre. */
      const tdInv = self.celdas.get(visita + "-" + local);
      if (tdInv) {
        tdInv.className = "jugado";
        tdInv.textContent = g.away_score + " - " + g.home_score;
        tocadas++;
      }
    });

    console.info("[matriz] celdas actualizadas sin reconstruir la tabla:", tocadas);
  },

  async reintentarResultados(btn) {
    btn.disabled = true;
    btn.textContent = "Reintentando…";

    try {
      const rg = await api.games();
      this.actualizarCeldas(rg.lista);           // la matriz NO se reconstruye
      toast("Resultados actualizados.", "info");
      ver("matrizRetryBox", false);
    } catch (err) {
      toast("La API sigue sin responder.", "error");
      console.error("[matriz] reintento fallido:", err);
    } finally {
      btn.disabled = false;
      btn.textContent = "Reintentar resultados";
    }
  },

  unmount() { this.celdas.clear(); }
};

/* ---------- Mapa de rutas: lo consume el router de main.js ---------- */

const vistas = {
  sedes:     { obj: vistaSedes,     seccion: "vista-sedes" },
  agenda:    { obj: vistaAgenda,    seccion: "vista-agenda" },
  timeline:  { obj: vistaTimeline,  seccion: "vista-timeline" },
  dashboard: { obj: vistaDashboard, seccion: "vista-dashboard" },
  matriz:    { obj: vistaMatriz,    seccion: "vista-matriz" }
};