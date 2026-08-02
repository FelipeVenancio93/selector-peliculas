/**
 * Compara las dos estrategias sobre el mismo catálogo y las mismas respuestas.
 *
 * La pregunta que responde: ¿qué se gana y qué se pierde al competir todo el
 * catálogo en vez de sortear 30 y podar?
 *
 *   node scripts/comparar_estrategias.js [rondas]
 */
import { readFile } from 'node:fs/promises';
import { crearSesion, crearSesionAfinidad, crearRng, puntuarOpcion } from '../app/js/engine.js';

const SESIONES = 600;
const SERVICIOS = ['netflix', 'disney', 'max', 'prime', 'mubi'];
const RONDAS_AF = Number(process.argv[2]) || 5;

const catalogo = JSON.parse(await readFile('data/movies.json', 'utf8')).peliculas;
const preguntas = JSON.parse(await readFile('questions/bank.json', 'utf8')).preguntas;

/** Afinidad media de una película con todas las respuestas dadas. */
function afinidad(pelicula, respuestas) {
  const ops = respuestas.flatMap((r) => r.opciones ?? [r.opcion]);
  return ops.reduce((a, o) => a + puntuarOpcion(pelicula, o), 0) / ops.length;
}

function correr(crear, opts) {
  const conteo = new Map();
  const primeras = new Map();
  const afinidades = [];
  const brechas = [];
  let ok = 0;

  for (let i = 0; i < SESIONES; i++) {
    const semilla = i * 2654435761 + 17;
    const rng = crearRng(semilla);
    const s = crear({ catalogo, preguntas, servicios: SERVICIOS, filtros: {}, historial: {}, semilla, ...opts });

    let primera = null;
    while (!s.terminada) {
      const q = s.proximaPregunta();
      if (!q) break;
      if (!primera) primera = q.id;
      s.responder(q, Math.floor(rng() * q.opciones.length));
    }

    const f = s.finalistas();
    if (f.length === 3) ok++;
    for (const x of f) conteo.set(x.id, (conteo.get(x.id) ?? 0) + 1);
    primeras.set(primera, (primeras.get(primera) ?? 0) + 1);

    // Afinidad de la ganadora, y cuánto le faltó respecto del mejor posible
    // de TODO el catálogo con esas mismas respuestas.
    const mejorGlobal = Math.max(...catalogo.map((p) => afinidad(p, s.respuestas)));
    const dio = afinidad(f[0], s.respuestas);
    afinidades.push(dio);
    brechas.push(mejorGlobal - dio);
  }

  const apar = [...conteo.values()];
  const slots = SESIONES * 3;
  const media = (a) => a.reduce((x, y) => x + y, 0) / a.length;

  return {
    ok,
    distintas: conteo.size,
    cobertura: (100 * conteo.size) / catalogo.length,
    masRepetida: (100 * Math.max(...apar)) / slots,
    // Cuánto del total se lo llevan las 20 películas más frecuentes
    top20: (100 * [...apar].sort((a, b) => b - a).slice(0, 20).reduce((a, b) => a + b, 0)) / slots,
    afinidad: media(afinidades),
    brecha: media(brechas),
    primeraMasComun: (100 * Math.max(...primeras.values())) / SESIONES,
    primerasDistintas: primeras.size,
  };
}

console.log(`\n=== RULETA (actual) vs AFINIDAD (${RONDAS_AF} preguntas) ===`);
console.log(`${SESIONES} sesiones · catálogo de ${catalogo.length} · respuestas al azar\n`);

const r = correr(crearSesion, {});
const a = correr(crearSesionAfinidad, { rondas: RONDAS_AF });

const fila = (etiqueta, x, y, fmt = (v) => v.toFixed(1), mejor = null) => {
  const flecha = mejor === null ? '' : mejor === 'a' ? '  ← afinidad' : '  ← ruleta';
  console.log(`  ${etiqueta.padEnd(42)} ${fmt(x).padStart(8)} ${fmt(y).padStart(10)}${flecha}`);
};

console.log(`  ${''.padEnd(42)} ${'RULETA'.padStart(8)} ${'AFINIDAD'.padStart(10)}\n`);
fila('Sesiones que terminan con 3', r.ok, a.ok, (v) => `${v}/${SESIONES}`);
fila('Afinidad media de la ganadora (0-100)', r.afinidad, a.afinidad, (v) => v.toFixed(1), 'a');
fila('Cuánto le faltó al mejor posible', r.brecha, a.brecha, (v) => v.toFixed(1), 'a');
console.log();
fila('Películas distintas que salieron', r.distintas, a.distintas, (v) => String(v), 'r');
fila('Cobertura del catálogo (%)', r.cobertura, a.cobertura, (v) => `${v.toFixed(1)}%`, 'r');
fila('La más repetida (% de slots)', r.masRepetida, a.masRepetida, (v) => `${v.toFixed(1)}%`, 'r');
fila('Las 20 más frecuentes acaparan (%)', r.top20, a.top20, (v) => `${v.toFixed(1)}%`, 'r');
console.log();
fila('Primeras preguntas distintas', r.primerasDistintas, a.primerasDistintas, (v) => String(v), 'r');
fila('La primera pregunta más común (%)', r.primeraMasComun, a.primeraMasComun, (v) => `${v.toFixed(1)}%`, 'r');

console.log(`\n  La flecha marca cuál gana en cada métrica.\n`);
