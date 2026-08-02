/**
 * ETAPA 2b — Ensamblar el dataset que consume la app.
 *
 * Junta metadata (curated) + atributos (enriched) en un solo JSON, y lo
 * achica todo lo posible: esto se descarga al celular y se cachea en el
 * service worker, así que cada KB importa.
 *
 * Recortes: sin indentación, sinopsis truncada (la app muestra 2 líneas),
 * fuera los campos que la app no usa (titulo_original, votos, idioma).
 *
 *   npm run build
 */
import { readFile, writeFile, stat } from 'node:fs/promises';
import { TODAS_LAS_DIMENSIONES, validarAtributos, SERVICIOS } from './lib/schema.js';

const MAX_SINOPSIS = 220;

const curadas = JSON.parse(await readFile('data/curated.json', 'utf8'));
const etiquetadas = JSON.parse(await readFile('data/enriched.json', 'utf8'));

const porId = Object.fromEntries(etiquetadas.map((a) => [a.tmdb_id, a]));

console.log('\n=== ETAPA 2b: ensamblar dataset ===\n');
console.log(`Curadas: ${curadas.length} · Etiquetadas: ${etiquetadas.length}`);

const peliculas = [];
const sinEtiquetar = [];
const invalidas = [];

for (const m of curadas) {
  const attrs = porId[m.tmdb_id];
  if (!attrs) {
    sinEtiquetar.push(m);
    continue;
  }
  const errores = validarAtributos(attrs);
  if (errores.length) {
    invalidas.push({ titulo: m.titulo, error: errores[0] });
    continue;
  }

  let sinopsis = m.sinopsis ?? '';
  if (sinopsis.length > MAX_SINOPSIS) {
    const corte = sinopsis.lastIndexOf(' ', MAX_SINOPSIS);
    sinopsis = sinopsis.slice(0, corte > 0 ? corte : MAX_SINOPSIS) + '…';
  }

  const pelicula = {
    id: m.tmdb_id,
    titulo: m.titulo,
    anio: m.anio,
    director: m.director,
    duracion: m.duracion,
    generos: m.generos,
    paises: m.paises,
    sinopsis,
    poster: m.poster,
    rating: Math.round(m.rating * 10) / 10,
    providers: m.providers,
  };
  for (const dim of TODAS_LAS_DIMENSIONES) pelicula[dim] = attrs[dim];

  peliculas.push(pelicula);
}

if (sinEtiquetar.length) {
  console.log(`\nSin etiquetar (corré 'npm run enrich'): ${sinEtiquetar.length}`);
  for (const m of sinEtiquetar.slice(0, 5)) console.log(`  · ${m.titulo} (${m.anio})`);
  if (sinEtiquetar.length > 5) console.log(`  · ... y ${sinEtiquetar.length - 5} más`);
}
if (invalidas.length) {
  console.log(`\nCon atributos inválidos: ${invalidas.length}`);
  for (const x of invalidas.slice(0, 5)) console.log(`  · ${x.titulo}: ${x.error}`);
}

// La app espera los ids de servicio y la base de posters; los metemos acá
// para no tener que duplicar esa config en el front.
const dataset = {
  generado: new Date().toISOString().slice(0, 10),
  poster_base: 'https://image.tmdb.org/t/p/w500',
  servicios: Object.fromEntries(
    Object.entries(SERVICIOS).map(([k, s]) => [k, s.nombre])
  ),
  peliculas,
};

await writeFile('data/movies.json', JSON.stringify(dataset), 'utf8');
await writeFile('app/movies.json', JSON.stringify(dataset), 'utf8');

// El banco también va a app/: lo desplegado tiene que ser autocontenido,
// sin leer de questions/ ni de data/.
const banco = JSON.parse(await readFile('questions/bank.json', 'utf8'));
await writeFile('app/bank.json', JSON.stringify({ preguntas: banco.preguntas }), 'utf8');

const { size } = await stat('data/movies.json');
const { size: sizeBanco } = await stat('app/bank.json');

console.log(`\n=== DATASET FINAL ===\n`);
console.log(`Películas: ${peliculas.length}`);
console.log(`Tamaño: ${(size / 1024).toFixed(0)} KB (${(size / 1024 / 1024).toFixed(2)} MB)`);
console.log(`Por película: ${Math.round(size / peliculas.length)} bytes`);
console.log(`Banco de preguntas: ${(sizeBanco / 1024).toFixed(0)} KB`);
console.log(`Total que baja el celular: ${((size + sizeBanco) / 1024).toFixed(0)} KB`);
console.log(`\nEscrito en data/movies.json, app/movies.json y app/bank.json\n`);
