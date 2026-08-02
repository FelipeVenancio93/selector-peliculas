/**
 * Interfaz. Pega el motor con el DOM y nada más: toda la lógica de selección
 * vive en engine.js, que no sabe que existe el navegador.
 *
 * Regla de diseño: durante las preguntas NO se muestran posters ni títulos.
 * Si ves las películas, elegís por película en vez de por ánimo, y se rompe
 * el mecanismo. Los posters aparecen recién en la pantalla final.
 */
import {
  crearSesion,
  crearSesionAfinidad,
  aplicarFiltros,
  filtrarPorServicios,
  RONDAS_AFINIDAD,
} from './engine.js';
import * as almacen from './storage.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

let DATOS = null;
let PREGUNTAS = [];
let servicios = [];
let sesion = null;
let preguntaActual = null;
let modo = 'cripticas'; // 'cripticas' | 'directas'
let personas = 1;       // 1 | 2
let estrategia = 'zapping'; // 'zapping' | 'afondo'

// En modo dos personas la MISMA pregunta se contesta dos veces (se pasa el
// teléfono) y recién ahí se poda. Acá se juntan las respuestas de la ronda.
let respuestasRonda = [];

/**
 * Devuelve el texto según el modo, con fallback al críptico.
 * Los perfiles no cambian: el modo es puramente de redacción.
 */
const textoPregunta = (q) => (modo === 'directas' && q.texto_literal ? q.texto_literal : q.texto);
const textoOpcion = (o) => (modo === 'directas' && o.label_literal ? o.label_literal : o.label);

// ────────────────────────────────────────────────────────────── pantallas ──

function mostrar(id) {
  $$('.pantalla').forEach((p) => p.classList.toggle('activa', p.id === id));
  window.scrollTo(0, 0);
}

// ─────────────────────────────────────────────────────────────── arranque ──

async function iniciar() {
  // Ambos los deja `npm run build` en app/. No se leen de questions/ ni data/
  // para que lo desplegado sea autocontenido.
  const [dataset, banco] = await Promise.all([
    fetch('movies.json').then((r) => r.json()),
    fetch('bank.json').then((r) => r.json()),
  ]);

  DATOS = dataset;
  PREGUNTAS = banco.preguntas;

  armarServicios();
  armarGeneros();
  conectarEventos();

  modo = almacen.leerModo();
  pintarModo();
  personas = almacen.leerPersonas();
  pintarPersonas();
  estrategia = almacen.leerEstrategia();

  servicios = almacen.leerServicios();
  $('#cargando').classList.add('listo');

  if (servicios?.length) {
    actualizarResumen();
    mostrar('pantalla-inicio');
  } else {
    mostrar('pantalla-servicios');
  }
}

// ──────────────────────────────────────────────────────────── 1. servicios ──

function armarServicios() {
  const cont = $('#lista-servicios');
  cont.innerHTML = '';
  const guardados = new Set(almacen.leerServicios() ?? []);

  for (const [clave, nombre] of Object.entries(DATOS.servicios)) {
    const b = document.createElement('button');
    b.className = 'servicio';
    b.textContent = nombre;
    b.dataset.clave = clave;
    b.setAttribute('aria-pressed', String(guardados.has(clave)));
    b.onclick = () => {
      b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      $('#btn-guardar-servicios').disabled = seleccionados().length === 0;
    };
    cont.append(b);
  }
  $('#btn-guardar-servicios').disabled = guardados.size === 0;
}

const seleccionados = () =>
  $$('.servicio[aria-pressed="true"]').map((b) => b.dataset.clave);

// ─────────────────────────────────────────────────────────────── 2. inicio ──

function armarGeneros() {
  const cuenta = new Map();
  for (const p of DATOS.peliculas) {
    for (const g of p.generos) cuenta.set(g, (cuenta.get(g) ?? 0) + 1);
  }
  const sel = $('#f-genero');
  [...cuenta.entries()]
    .filter(([, n]) => n >= 15)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([g]) => sel.append(new Option(g, g)));
}

function leerFiltros() {
  const decada = $('#f-decada').value;
  const genero = $('#f-genero').value;
  const duracion = $('#f-duracion').value;
  return {
    decadas: decada ? [decada] : undefined,
    generos: genero ? [genero] : undefined,
    duracionMax: duracion ? Number(duracion) : undefined,
  };
}

function disponibles(filtros = {}) {
  return aplicarFiltros(filtrarPorServicios(DATOS.peliculas, servicios), filtros).length;
}

const NOTA_MODO = {
  cripticas: 'Preguntas oblicuas, para dejarse llevar.',
  directas: 'Las mismas preguntas, dichas sin vueltas.',
};

const NOTA_ESTRATEGIA = {
  zapping: '30 películas al azar y 3 preguntas. Sorprende más.',
  afondo: `Compiten las 800 y son ${RONDAS_AFINIDAD} preguntas. Devuelve la mejor coincidencia real, pero con respuestas parecidas repite.`,
};

const NOTA_PERSONAS = {
  1: 'Tres preguntas y listo.',
  2: 'Cada pregunta la contestan los dos, pasándose el teléfono. Gana la que menos disguste a alguno, no el promedio.',
};

function pintarModo() {
  $$('.modo-op').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === modo)));
  $('#modo-nota').textContent = NOTA_MODO[modo];
}

function pintarEstrategia() {
  $$('.estrategia-op').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.estrategia === estrategia))
  );
  const n = disponibles();
  $('#estrategia-nota').textContent =
    estrategia === 'afondo'
      ? `Compiten las ${n} y son ${RONDAS_AFINIDAD} preguntas. Devuelve la mejor coincidencia real, pero con respuestas parecidas repite.`
      : NOTA_ESTRATEGIA.zapping;
}

function pintarPersonas() {
  $$('.personas-op').forEach((b) =>
    b.setAttribute('aria-pressed', String(Number(b.dataset.personas) === personas))
  );
  $('#personas-nota').textContent = NOTA_PERSONAS[personas];
}

function actualizarResumen() {
  const n = disponibles();
  const nombres = servicios.map((s) => DATOS.servicios[s]).join(', ');
  $('#resumen-catalogo').textContent = `${n} películas en ${nombres}.`;
  pintarEstrategia(); // la nota de "a fondo" cita el total disponible
}

function actualizarCuentaFiltros() {
  const n = disponibles(leerFiltros());
  const el = $('#filtros-cuenta');
  el.textContent =
    n < 12
      ? `Quedan ${n}. Muy pocas para preguntar — aflojá algún filtro.`
      : `Quedan ${n} películas.`;
  $('#btn-empezar').disabled = n < 12;
}

// ─────────────────────────────────────────────────────────── 3. preguntas ──

function empezar() {
  respuestasRonda = [];
  const crear = estrategia === 'afondo' ? crearSesionAfinidad : crearSesion;
  sesion = crear({
    catalogo: DATOS.peliculas,
    preguntas: PREGUNTAS,
    servicios,
    filtros: leerFiltros(),
    historial: almacen.leerHistorial(),
    personas,
  });
  siguientePregunta();
}

function siguientePregunta() {
  if (sesion.terminada) return mostrarResultado();

  preguntaActual = sesion.proximaPregunta();
  if (!preguntaActual) return mostrarResultado();

  respuestasRonda = [];
  pintarPregunta();
  mostrar('pantalla-pregunta');
}

/** Repinta la pregunta actual. En modo dos, se llama una vez por persona. */
function pintarPregunta() {
  const total = estrategia === 'afondo' ? RONDAS_AFINIDAD : 3;
  $('#ronda-num').textContent = `Pregunta ${sesion.ronda + 1} de ${total}`;

  // En "a fondo" nadie se elimina: el contador de candidatas mentiría. Se
  // muestra cuántas están compitiendo, que es lo que de verdad pasa.
  $('#quedan').textContent =
    estrategia === 'afondo'
      ? `${sesion.universo.length} compitiendo`
      : `${sesion.pool.length} candidatas`;
  $('#texto-pregunta').textContent = textoPregunta(preguntaActual);

  const turno = $('#turno');
  if (personas > 1) {
    turno.textContent =
      respuestasRonda.length === 0 ? 'Contesta la persona 1' : 'Pasale el teléfono · persona 2';
    turno.classList.remove('oculto');
  } else {
    turno.classList.add('oculto');
  }

  const cont = $('#opciones');
  cont.innerHTML = '';
  preguntaActual.opciones.forEach((o, i) => {
    const b = document.createElement('button');
    b.className = 'opcion';
    b.textContent = textoOpcion(o);
    b.onclick = () => responder(i);
    cont.append(b);
  });
}

function responder(indice) {
  respuestasRonda.push(indice);

  // Con dos personas, la primera respuesta no poda: se repinta la misma
  // pregunta para que conteste la otra. Recién con las dos se avanza.
  if (respuestasRonda.length < personas) {
    pintarPregunta();
    return;
  }

  sesion.responder(preguntaActual, respuestasRonda);
  siguientePregunta();
}

// ────────────────────────────────────────────────────────── 4. resultado ──

function mostrarResultado() {
  const finalistas = sesion.finalistas();
  almacen.registrarMostradas(finalistas.map((f) => f.id));

  const cont = $('#finalistas');
  cont.innerHTML = '';
  for (const f of finalistas) cont.append(tarjeta(f));

  mostrar('pantalla-resultado');
}

function tarjeta(f) {
  const el = document.createElement('article');
  el.className = 'tarjeta';

  const img = document.createElement('img');
  img.className = 'poster';
  img.loading = 'lazy';
  img.alt = '';
  if (f.poster) img.src = DATOS.poster_base + f.poster;
  // Sin internet (modo offline) el poster no carga: lo escondemos y listo.
  img.onerror = () => { img.style.visibility = 'hidden'; };

  const info = document.createElement('div');

  const h3 = document.createElement('h3');
  h3.textContent = f.titulo;

  const ficha = document.createElement('p');
  ficha.className = 'ficha';
  ficha.textContent = [f.anio, f.director, `${f.duracion} min`, `★ ${f.rating}`]
    .filter(Boolean)
    .join(' · ');

  const porque = document.createElement('p');
  porque.className = 'porque';
  porque.textContent = f.porque;

  const donde = document.createElement('div');
  donde.className = 'donde';
  if (f.coincidencia) {
    const chip = document.createElement('span');
    chip.className = 'chip consenso';
    chip.textContent = '✓ Les cerró a los dos';
    donde.append(chip);
  }
  for (const s of f.providers) {
    if (!servicios.includes(s)) continue;
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = DATOS.servicios[s];
    donde.append(chip);
  }

  const acciones = document.createElement('div');
  acciones.className = 'acciones-tarjeta';
  acciones.append(
    boton('Esta veo', 'mini elegir', () => {
      almacen.marcarElegida(f.id);
      el.style.opacity = '.5';
      [...acciones.children].forEach((b) => (b.disabled = true));
    }),
    boton('Ya la vi', 'mini', () => {
      almacen.marcarVista(f.id);
      el.remove();
    }),
    boton('No me interesa', 'mini', () => {
      almacen.marcarDescartada(f.id);
      el.remove();
    })
  );

  info.append(h3, ficha, porque, donde, acciones);
  el.append(img, info);
  return el;
}

function boton(texto, clase, onclick) {
  const b = document.createElement('button');
  b.className = clase;
  b.textContent = texto;
  b.onclick = onclick;
  return b;
}

// ─────────────────────────────────────────────────────────── 5. historial ──

function mostrarHistorial() {
  const titulos = Object.fromEntries(DATOS.peliculas.map((p) => [p.id, p]));
  const filas = almacen.historialVisible();
  const cont = $('#lista-historial');
  cont.innerHTML = '';

  if (!filas.length) {
    cont.innerHTML = '<p class="vacio">Todavía no marcaste ninguna.</p>';
  } else {
    for (const { id, estado } of filas.reverse()) {
      const p = titulos[id];
      if (!p) continue;
      const fila = document.createElement('div');
      fila.className = 'fila-historial';
      const nombre = document.createElement('span');
      nombre.textContent = `${p.titulo} (${p.anio})`;
      const der = document.createElement('span');
      der.className = 'estado';
      der.textContent = estado;
      const quitar = boton('✕', 'mini', () => {
        almacen.olvidar(id);
        fila.remove();
      });
      fila.append(nombre, der, quitar);
      cont.append(fila);
    }
  }
  mostrar('pantalla-historial');
}

// ──────────────────────────────────────────────────────────────── eventos ──

function conectarEventos() {
  $('#btn-guardar-servicios').onclick = () => {
    servicios = seleccionados();
    almacen.guardarServicios(servicios);
    actualizarResumen();
    mostrar('pantalla-inicio');
  };

  $('#btn-empezar').onclick = empezar;

  $$('.modo-op').forEach((b) => {
    b.onclick = () => {
      modo = b.dataset.modo;
      almacen.guardarModo(modo);
      pintarModo();
    };
  });

  $$('.personas-op').forEach((b) => {
    b.onclick = () => {
      personas = Number(b.dataset.personas);
      almacen.guardarPersonas(personas);
      pintarPersonas();
    };
  });

  $$('.estrategia-op').forEach((b) => {
    b.onclick = () => {
      estrategia = b.dataset.estrategia;
      almacen.guardarEstrategia(estrategia);
      pintarEstrategia();
    };
  });

  $('#btn-toggle-filtros').onclick = () => {
    const f = $('#filtros');
    f.classList.toggle('oculto');
    if (!f.classList.contains('oculto')) actualizarCuentaFiltros();
  };

  ['#f-decada', '#f-genero', '#f-duracion'].forEach((sel) => {
    $(sel).onchange = actualizarCuentaFiltros;
  });

  $('#btn-cancelar').onclick = () => mostrar('pantalla-inicio');
  $('#btn-otra-ronda').onclick = empezar;
  $('#btn-volver-inicio').onclick = () => {
    actualizarResumen();
    mostrar('pantalla-inicio');
  };

  $('#btn-cambiar-servicios').onclick = () => {
    armarServicios();
    mostrar('pantalla-servicios');
  };

  $('#btn-ver-historial').onclick = mostrarHistorial;
  $('#btn-salir-historial').onclick = () => mostrar('pantalla-inicio');
  $('#btn-borrar-historial').onclick = () => {
    if (confirm('¿Borrar todo el historial? No se puede deshacer.')) {
      almacen.borrarHistorial();
      mostrarHistorial();
    }
  };
}

// ────────────────────────────────────────────────────────────────── PWA ────

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

iniciar().catch((err) => {
  $('#cargando').textContent = `No se pudo cargar el catálogo: ${err.message}`;
});
