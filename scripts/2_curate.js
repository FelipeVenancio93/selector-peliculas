/**
 * ETAPA 1b — Curar el pool bajado a ~800 películas con diversidad garantizada.
 *
 * El problema a evitar: si ordenás por calidad y cortás en 800, te quedan 800
 * películas de Netflix de los últimos 10 años. La diversidad no sale sola.
 *
 * Cómo lo resolvemos:
 *   1. Puntaje bayesiano — una peli con 9.5 y 40 votos NO le gana a una con
 *      8.4 y 20.000. La media global tira de las poco votadas hacia el centro.
 *   2. Servicio primario = el MÁS ESCASO de los que la tienen. Una película que
 *      está en MUBI y en Netflix cuenta como MUBI. Así el catálogo chico no
 *      queda sepultado bajo el grande.
 *   3. Selección por rondas sobre buckets (servicio × década): en cada vuelta
 *      cada bucket aporta su mejor película pendiente. Nadie se queda afuera.
 *   4. Tope por director, para no terminar con 15 de Nolan y ningún coreano.
 *
 *   npm run curate
 */
import { readFile, writeFile } from 'node:fs/promises';
import { SERVICIOS } from './lib/schema.js';

const OBJETIVO = 800;
const MAX_POR_DIRECTOR = 4;

// Votos "imaginarios" anclados en la media global. Es el dial calidad-vs-popularidad:
//   alto  (500+) = una peli necesita MUCHOS votos para que su rating cuente → gana lo masivo
//   bajo  (~50)  = el rating manda casi sin corrección → entra ruido (9.5 con 30 votos)
// 150 deja que una película con ~300 votos y 8.2 le gane a una con 20.000 y 7.4,
// que es exactamente el criterio pedido: importa la calificación, no cuánta gente la vio.
const PESO_PRIOR = 150;

// Piso de calidad. El round-robin reparte por bucket, y los buckets flacos
// (MUBI×clásico, Netflix×1970s) tienden a raspar el fondo del tarro con tal de
// aportar su cuota: así entraban Plan 9, Supergirl y Showgirls.
// Con piso, un bucket pobre simplemente aporta menos. Preferimos 750 buenas
// que 800 con 50 de relleno.
const SCORE_MINIMO = 6.5;

// Piso por servicio, antes del reparto por bucket.
//
// El round-robin reparte por (servicio × década), lo que premia a los catálogos
// repartidos en el tiempo y castiga a los concentrados. Apple TV+ es casi todo
// 2020s: tenía 61 películas disponibles y el reparto le daba solo 28. Alguien
// que paga únicamente Apple se quedaba con un catálogo inusable.
//
// Este piso corre primero y le asegura a cada servicio sus mejores N (o todas
// las que tenga, si tiene menos). El bucket reparte lo que sobra.
const MINIMO_POR_SERVICIO = 60;

const crudas = JSON.parse(await readFile('data/raw/peliculas.json', 'utf8'));
const overrides = JSON.parse(await readFile('data/overrides.json', 'utf8'));

const excluidas = new Set(overrides.excluir ?? []);
const forzadas = new Set(overrides.incluir ?? []);

console.log(`\n=== ETAPA 1b: curar a ~${OBJETIVO} ===\n`);
console.log(`Entrada: ${crudas.length} películas`);

// ------------------------------------------------------- limpieza y dedupe

const vistas = new Set();
const limpias = [];

for (const p of crudas) {
  if (excluidas.has(p.tmdb_id)) continue;
  if (!p.sinopsis || p.sinopsis.length < 40) continue; // sin sinopsis no se puede etiquetar
  if (!p.duracion || p.duracion < 60) continue;        // cortos y datos rotos afuera
  if (p.votos < 30) continue;                          // ruido estadístico

  const huella = `${p.titulo_original?.toLowerCase()}|${p.anio}`;
  if (vistas.has(huella)) continue;
  vistas.add(huella);

  limpias.push(p);
}

console.log(`Tras limpieza y dedupe: ${limpias.length}`);

// ---------------------------------------------------------- puntaje bayesiano

const mediaGlobal =
  limpias.reduce((acc, p) => acc + (p.rating ?? 0), 0) / (limpias.length || 1);

for (const p of limpias) {
  const v = p.votos;
  const R = p.rating ?? mediaGlobal;
  p._score = (v / (v + PESO_PRIOR)) * R + (PESO_PRIOR / (v + PESO_PRIOR)) * mediaGlobal;
}

console.log(`Media global de rating: ${mediaGlobal.toFixed(2)}`);

// ------------------------------------------------ servicio primario (el escaso)

const tamanoCatalogo = {};
for (const clave of Object.keys(SERVICIOS)) tamanoCatalogo[clave] = 0;
for (const p of limpias) for (const s of p.providers) tamanoCatalogo[s]++;

console.log('\nTamaño de catálogo por servicio (define la escasez):');
for (const [clave, n] of Object.entries(tamanoCatalogo).sort((a, b) => a[1] - b[1])) {
  console.log(`  ${SERVICIOS[clave].nombre.padEnd(14)} ${n}`);
}

for (const p of limpias) {
  p._servicioPrimario = p.providers.reduce(
    (escaso, s) => (tamanoCatalogo[s] < tamanoCatalogo[escaso] ? s : escaso),
    p.providers[0]
  );
}

// ------------------------------------------------------------------- buckets

function decadaDe(anio) {
  if (anio < 1970) return 'clasico';
  return `${Math.floor(anio / 10) * 10}s`;
}

const buckets = new Map(); // "servicio|decada" -> [peliculas ordenadas]

for (const p of limpias) {
  const clave = `${p._servicioPrimario}|${decadaDe(p.anio)}`;
  if (!buckets.has(clave)) buckets.set(clave, []);
  buckets.get(clave).push(p);
}
for (const lista of buckets.values()) lista.sort((a, b) => b._score - a._score);

const sobrePiso = limpias.filter((p) => p._score >= SCORE_MINIMO).length;
console.log(`\n${buckets.size} buckets (servicio × década)`);
console.log(`Sobre el piso de calidad (${SCORE_MINIMO}): ${sobrePiso} de ${limpias.length}`);

// ------------------------------------------------------- selección por rondas

const seleccionadas = [];
const yaElegidas = new Set();
const porDirector = new Map();

function intentarAgregar(p) {
  if (yaElegidas.has(p.tmdb_id)) return false;
  if (p._score < SCORE_MINIMO) return false;
  const dir = p.director ?? '(sin director)';
  if ((porDirector.get(dir) ?? 0) >= MAX_POR_DIRECTOR) return false;

  seleccionadas.push(p);
  yaElegidas.add(p.tmdb_id);
  porDirector.set(dir, (porDirector.get(dir) ?? 0) + 1);
  return true;
}

// Las forzadas por override entran primero, sin pasar por el tope de director.
for (const p of limpias) {
  if (forzadas.has(p.tmdb_id) && !yaElegidas.has(p.tmdb_id)) {
    seleccionadas.push(p);
    yaElegidas.add(p.tmdb_id);
    const dir = p.director ?? '(sin director)';
    porDirector.set(dir, (porDirector.get(dir) ?? 0) + 1);
  }
}
if (forzadas.size) console.log(`Forzadas por override: ${forzadas.size}`);

// Piso por servicio: del más escaso al más grande, para que el escaso elija
// primero cuando una película está en varios.
const porEscasez = Object.keys(SERVICIOS).sort(
  (a, b) => tamanoCatalogo[a] - tamanoCatalogo[b]
);

console.log('\nPiso por servicio:');
for (const clave of porEscasez) {
  const suyas = limpias
    .filter((p) => p.providers.includes(clave))
    .sort((a, b) => b._score - a._score);

  const yaTiene = () => seleccionadas.filter((p) => p.providers.includes(clave)).length;
  let agregadas = 0;
  for (const p of suyas) {
    if (yaTiene() >= MINIMO_POR_SERVICIO) break;
    if (intentarAgregar(p)) agregadas++;
  }
  console.log(
    `  ${SERVICIOS[clave].nombre.padEnd(14)} ${String(yaTiene()).padStart(3)} aseguradas` +
      ` (${agregadas} nuevas, de ${suyas.length} disponibles)`
  );
}

// Round-robin: cada bucket aporta de a una por vuelta, del mejor al peor.
const punteros = new Map([...buckets.keys()].map((k) => [k, 0]));
let quedanBuckets = true;

while (seleccionadas.length < OBJETIVO && quedanBuckets) {
  quedanBuckets = false;
  for (const [clave, lista] of buckets) {
    if (seleccionadas.length >= OBJETIVO) break;

    let i = punteros.get(clave);
    // Avanza hasta encontrar una que se pueda agregar (o agotar el bucket).
    while (i < lista.length && !intentarAgregar(lista[i])) i++;
    if (i < lista.length) i++; // consumimos la que agregamos
    punteros.set(clave, i);

    if (i < lista.length) quedanBuckets = true;
  }
}

// ------------------------------------------------------------------ reporte

seleccionadas.sort((a, b) => b._score - a._score);

const limpiar = ({ _score, _servicioPrimario, ...resto }) => resto;
const finales = seleccionadas.map(limpiar);

await writeFile('data/curated.json', JSON.stringify(finales, null, 2), 'utf8');

const cuenta = (fn) => {
  const m = {};
  for (const p of seleccionadas) {
    const k = fn(p);
    if (Array.isArray(k)) for (const x of k) m[x] = (m[x] ?? 0) + 1;
    else m[k] = (m[k] ?? 0) + 1;
  }
  return m;
};

console.log(`\n=== SELECCIONADAS: ${seleccionadas.length} ===\n`);

console.log('Por servicio primario (el criterio de reparto):');
for (const [k, n] of Object.entries(cuenta((p) => p._servicioPrimario)).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${SERVICIOS[k].nombre.padEnd(14)} ${n}`);
}

console.log('\nDisponibilidad real (una peli puede estar en varios):');
for (const [k, n] of Object.entries(cuenta((p) => p.providers)).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${SERVICIOS[k].nombre.padEnd(14)} ${n}`);
}

console.log('\nPor década:');
for (const [k, n] of Object.entries(cuenta((p) => decadaDe(p.anio))).sort()) {
  console.log(`  ${k.padEnd(14)} ${n}`);
}

console.log('\nTop 10 países:');
const paises = Object.entries(cuenta((p) => p.paises)).sort((a, b) => b[1] - a[1]).slice(0, 10);
for (const [k, n] of paises) console.log(`  ${k.padEnd(14)} ${n}`);

console.log('\nTop 10 géneros:');
const generos = Object.entries(cuenta((p) => p.generos)).sort((a, b) => b[1] - a[1]).slice(0, 10);
for (const [k, n] of generos) console.log(`  ${k.padEnd(22)} ${n}`);

const idiomas = Object.keys(cuenta((p) => p.idioma)).length;
console.log(`\nIdiomas originales distintos: ${idiomas}`);
console.log(`Directores distintos: ${porDirector.size}`);
console.log(`Duración media: ${Math.round(seleccionadas.reduce((a, p) => a + p.duracion, 0) / seleccionadas.length)} min`);

console.log(`\nGuardado en data/curated.json\n`);
