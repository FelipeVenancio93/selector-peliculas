/**
 * Persistencia local. Nada sale del dispositivo: sin cuentas, sin servidor.
 *
 * Guardamos:
 *   - qué servicios paga el usuario (se pregunta una sola vez)
 *   - historial: qué vio, qué descartó, qué eligió, qué se le mostró
 *
 * El historial de "mostradas" es el que evita que la app te ofrezca las mismas
 * tres películas todas las noches. Se poda para que no crezca sin control.
 */

const CLAVE_SERVICIOS = 'selector:servicios';
const CLAVE_HISTORIAL = 'selector:historial';
const CLAVE_MODO = 'selector:modo-preguntas';
const CLAVE_PERSONAS = 'selector:personas';
const CLAVE_ESTRATEGIA = 'selector:estrategia';
const MAX_MOSTRADAS = 250; // más que eso y el muestreo se queda sin de dónde elegir

function leer(clave, porDefecto) {
  try {
    const crudo = localStorage.getItem(clave);
    return crudo ? JSON.parse(crudo) : porDefecto;
  } catch {
    return porDefecto;
  }
}

function escribir(clave, valor) {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    // Modo incógnito o cuota llena: la app sigue funcionando, solo no recuerda.
  }
}

// ──────────────────────────────────────────────────────────── servicios ───

export function leerServicios() {
  return leer(CLAVE_SERVICIOS, null);
}

export function guardarServicios(servicios) {
  escribir(CLAVE_SERVICIOS, servicios);
}

// ───────────────────────────────────────────────── modo de las preguntas ───

/**
 * 'cripticas' (default) | 'directas'
 *
 * Solo cambia qué texto se renderiza. Los perfiles son los mismos, así que el
 * motor, la entropía y los resultados son idénticos en los dos modos.
 */
export function leerModo() {
  const m = leer(CLAVE_MODO, 'cripticas');
  return m === 'directas' ? 'directas' : 'cripticas';
}

export function guardarModo(modo) {
  escribir(CLAVE_MODO, modo === 'directas' ? 'directas' : 'cripticas');
}

/** Cuántas personas van a ver: 1 o 2. */
export function leerPersonas() {
  return leer(CLAVE_PERSONAS, 1) === 2 ? 2 : 1;
}

export function guardarPersonas(n) {
  escribir(CLAVE_PERSONAS, n === 2 ? 2 : 1);
}

/**
 * 'zapping' (default) — 30 al azar, 3 preguntas, sorpresa.
 * 'afondo' — todo el catálogo, 5 preguntas, la mejor coincidencia real.
 */
export function leerEstrategia() {
  return leer(CLAVE_ESTRATEGIA, 'zapping') === 'afondo' ? 'afondo' : 'zapping';
}

export function guardarEstrategia(e) {
  escribir(CLAVE_ESTRATEGIA, e === 'afondo' ? 'afondo' : 'zapping');
}

// ──────────────────────────────────────────────────────────── historial ───

const VACIO = { vistas: [], descartadas: [], elegidas: [], mostradas: [] };

export function leerHistorial() {
  const h = leer(CLAVE_HISTORIAL, VACIO);
  return { ...VACIO, ...h };
}

function guardarHistorial(h) {
  escribir(CLAVE_HISTORIAL, h);
}

function agregarA(lista, id) {
  return lista.includes(id) ? lista : [...lista, id];
}

/** "Ya la vi" — no vuelve a aparecer. */
export function marcarVista(id) {
  const h = leerHistorial();
  h.vistas = agregarA(h.vistas, id);
  h.descartadas = h.descartadas.filter((x) => x !== id);
  guardarHistorial(h);
  return h;
}

/** "No me interesa" — no vuelve a aparecer. */
export function marcarDescartada(id) {
  const h = leerHistorial();
  h.descartadas = agregarA(h.descartadas, id);
  guardarHistorial(h);
  return h;
}

/** "Esta veo" — se registra como elegida y también como vista. */
export function marcarElegida(id) {
  const h = leerHistorial();
  h.elegidas = agregarA(h.elegidas, id);
  h.vistas = agregarA(h.vistas, id);
  guardarHistorial(h);
  return h;
}

/** Registra que estas películas se ofrecieron, para no repetirlas enseguida. */
export function registrarMostradas(ids) {
  const h = leerHistorial();
  // Las más recientes al final; si nos pasamos del tope, soltamos las viejas
  // (una película mostrada hace 300 rondas ya puede volver a aparecer).
  h.mostradas = [...h.mostradas.filter((x) => !ids.includes(x)), ...ids].slice(-MAX_MOSTRADAS);
  guardarHistorial(h);
  return h;
}

export function olvidar(id) {
  const h = leerHistorial();
  h.vistas = h.vistas.filter((x) => x !== id);
  h.descartadas = h.descartadas.filter((x) => x !== id);
  h.elegidas = h.elegidas.filter((x) => x !== id);
  guardarHistorial(h);
  return h;
}

export function borrarHistorial() {
  escribir(CLAVE_HISTORIAL, VACIO);
  return { ...VACIO };
}

/** Ids con decisión explícita, con su estado, para la pantalla de historial. */
export function historialVisible() {
  const h = leerHistorial();
  const estados = new Map();
  for (const id of h.descartadas) estados.set(id, 'no me interesa');
  for (const id of h.vistas) estados.set(id, 'ya la vi');
  for (const id of h.elegidas) estados.set(id, 'la elegí');
  return [...estados.entries()].map(([id, estado]) => ({ id, estado }));
}
