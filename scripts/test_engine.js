/**
 * Test del motor: 500 sesiones simuladas, sin navegador.
 *
 * No verifica "que compile" — verifica que el motor haga bien su trabajo:
 *   1. ¿Toda sesión termina con 3 películas?
 *   2. ¿Los resultados son diversos, o siempre salen las mismas 10?
 *   3. ¿Las preguntas varían, o siempre pregunta lo mismo?
 *   4. ¿Las preguntas elegidas parten bien el pool (entropía alta)?
 *   5. ¿Las explicaciones tienen sentido?
 *
 *   npm run test:engine
 */
import { readFile } from 'node:fs/promises';
import { crearSesion, crearRng, evaluarPregunta } from '../app/js/engine.js';

const SESIONES = 500;
const SERVICIOS_TEST = ['netflix', 'disney', 'max', 'prime', 'mubi'];

const dataset = JSON.parse(await readFile('data/movies.json', 'utf8'));
const banco = JSON.parse(await readFile('questions/bank.json', 'utf8'));
const catalogo = dataset.peliculas;
const preguntas = banco.preguntas;

console.log(`\n=== TEST DEL MOTOR ===\n`);
console.log(`Catálogo: ${catalogo.length} películas · Banco: ${preguntas.length} preguntas`);
console.log(`Simulando ${SESIONES} sesiones...\n`);

const conteoFinalistas = new Map();
const conteoPreguntas = new Map();
const entropias = [];
const problemas = [];
let sesionesOk = 0;
const ejemplos = [];

const t0 = Date.now();

for (let i = 0; i < SESIONES; i++) {
  const rng = crearRng(i * 7919 + 13);
  const sesion = crearSesion({
    catalogo,
    preguntas,
    servicios: SERVICIOS_TEST,
    filtros: {},
    historial: {},
    semilla: i * 7919 + 13,
  });

  const traza = [];

  while (!sesion.terminada) {
    const pregunta = sesion.proximaPregunta();
    if (!pregunta) {
      problemas.push(`sesión ${i}: se quedó sin preguntas en la ronda ${sesion.ronda}`);
      break;
    }

    entropias.push(evaluarPregunta(sesion.pool, pregunta));
    conteoPreguntas.set(pregunta.id, (conteoPreguntas.get(pregunta.id) ?? 0) + 1);

    // Usuario simulado: responde al azar.
    const indice = Math.floor(rng() * pregunta.opciones.length);
    traza.push({ texto: pregunta.texto, elegido: pregunta.opciones[indice].label });
    sesion.responder(pregunta, indice);
  }

  const finalistas = sesion.finalistas();

  if (finalistas.length !== 3) {
    problemas.push(`sesión ${i}: terminó con ${finalistas.length} finalistas, no 3`);
  } else {
    sesionesOk++;
  }

  for (const f of finalistas) {
    conteoFinalistas.set(f.id, (conteoFinalistas.get(f.id) ?? 0) + 1);
  }

  if (i < 3) ejemplos.push({ traza, finalistas });
}

const segundos = (Date.now() - t0) / 1000;

// ------------------------------------------------------------- resultados

console.log('--- 1. INTEGRIDAD ---');
console.log(`  Sesiones con exactamente 3 finalistas: ${sesionesOk}/${SESIONES}`);
if (problemas.length) {
  console.log(`  PROBLEMAS: ${problemas.length}`);
  for (const p of problemas.slice(0, 5)) console.log(`    ✗ ${p}`);
}

console.log('\n--- 2. DIVERSIDAD DE RESULTADOS ---');
const apariciones = [...conteoFinalistas.values()];
const totalSlots = SESIONES * 3;
const masFrecuente = Math.max(...apariciones);
console.log(`  Películas distintas que aparecieron: ${conteoFinalistas.size} de ${catalogo.length}`);
console.log(`  Cobertura del catálogo: ${((conteoFinalistas.size / catalogo.length) * 100).toFixed(1)}%`);
console.log(`  La más repetida salió ${masFrecuente} veces (${((masFrecuente / totalSlots) * 100).toFixed(2)}% de los slots)`);

const top5 = [...conteoFinalistas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
const titulos = Object.fromEntries(catalogo.map((p) => [p.id, p.titulo]));
console.log('  Top 5 más frecuentes:');
for (const [id, n] of top5) console.log(`    ${String(n).padStart(3)}×  ${titulos[id]}`);

console.log('\n--- 3. VARIEDAD DE PREGUNTAS ---');
console.log(`  Preguntas usadas: ${conteoPreguntas.size} de ${preguntas.length}`);
const preguntasOrden = [...conteoPreguntas.entries()].sort((a, b) => b[1] - a[1]);
const totalPreguntas = SESIONES * 3;
console.log(`  Más usada: "${preguntasOrden[0][0]}" en ${((preguntasOrden[0][1] / totalPreguntas) * 100).toFixed(1)}% de las rondas`);
const nunca = preguntas.filter((q) => !conteoPreguntas.has(q.id)).map((q) => q.id);
if (nunca.length) console.log(`  Nunca elegidas: ${nunca.join(', ')}`);

console.log('\n--- 4. CALIDAD DE LAS PREGUNTAS (entropía) ---');
entropias.sort((a, b) => a - b);
const media = entropias.reduce((a, b) => a + b, 0) / entropias.length;
console.log(`  Media: ${media.toFixed(3)}  (1.0 = parte perfecto, 0 = no descarta nada)`);
console.log(`  Mediana: ${entropias[Math.floor(entropias.length / 2)].toFixed(3)}`);
console.log(`  Peor caso: ${entropias[0].toFixed(3)}`);
const malas = entropias.filter((e) => e < 0.3).length;
console.log(`  Rondas con entropía < 0.3: ${malas} (${((malas / entropias.length) * 100).toFixed(1)}%)`);

console.log('\n--- 5. EJEMPLOS DE SESIÓN ---');
for (const [n, ej] of ejemplos.entries()) {
  console.log(`\n  Sesión ${n + 1}:`);
  for (const t of ej.traza) console.log(`    · ${t.texto}\n        → ${t.elegido}`);
  console.log(`    Resultado:`);
  for (const f of ej.finalistas) {
    console.log(`      ${f.titulo} (${f.anio}) — ${f.porque}`);
  }
}

console.log(`\n${SESIONES} sesiones en ${segundos.toFixed(1)}s (${((segundos / SESIONES) * 1000).toFixed(1)} ms cada una)`);

// ------------------------------------------------------------- veredicto

const fallas = [];
if (sesionesOk < SESIONES) fallas.push(`${SESIONES - sesionesOk} sesiones no terminaron con 3 finalistas`);
if (masFrecuente / totalSlots > 0.05) fallas.push(`una película acapara el ${((masFrecuente / totalSlots) * 100).toFixed(1)}% de los resultados (límite: 5%)`);
if (conteoFinalistas.size < catalogo.length * 0.3) fallas.push(`solo el ${((conteoFinalistas.size / catalogo.length) * 100).toFixed(0)}% del catálogo aparece alguna vez (mínimo: 30%)`);
if (media < 0.5) fallas.push(`entropía media ${media.toFixed(2)} demasiado baja (mínimo: 0.5)`);

if (fallas.length) {
  console.log(`\n=== FALLA ===`);
  for (const f of fallas) console.log(`  ✗ ${f}`);
  console.log();
  process.exit(1);
}
console.log(`\n=== OK ===\n`);
