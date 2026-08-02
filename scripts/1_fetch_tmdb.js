/**
 * ETAPA 1a — Descubrir y bajar el catálogo real.
 *
 * Estrategia "balanceada": en vez de pedir "las más populares" (que devuelve
 * Netflix y nada más), barremos cada servicio × cada década por separado, y
 * con dos criterios de orden distintos (popularidad y calificación). Así MUBI
 * y el cine viejo entran al pool en vez de quedar sepultados bajo el volumen
 * de Netflix.
 *
 * El detalle de cada película se pide con append_to_response, así que créditos
 * y proveedores vienen en la MISMA request. Eso baja ~4500 requests a ~1700.
 *
 * Todo se cachea en data/raw/cache/. Correrlo dos veces no vuelve a bajar nada.
 *
 *   npm run fetch
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { get, WATCH_REGION } from './lib/tmdb.js';
import { SERVICIOS, TIPO_DISPONIBILIDAD } from './lib/schema.js';

const IDIOMA = 'es-MX'; // TMDb no tiene es-AR; es-MX es el español neutro de la región

const DECADAS = [
  { id: 'clasico', etiqueta: 'hasta 1969', desde: '1920-01-01', hasta: '1969-12-31' },
  { id: '1970s',   etiqueta: '1970s',      desde: '1970-01-01', hasta: '1979-12-31' },
  { id: '1980s',   etiqueta: '1980s',      desde: '1980-01-01', hasta: '1989-12-31' },
  { id: '1990s',   etiqueta: '1990s',      desde: '1990-01-01', hasta: '1999-12-31' },
  { id: '2000s',   etiqueta: '2000s',      desde: '2000-01-01', hasta: '2009-12-31' },
  { id: '2010s',   etiqueta: '2010s',      desde: '2010-01-01', hasta: '2019-12-31' },
  { id: '2020s',   etiqueta: '2020s',      desde: '2020-01-01', hasta: '2039-12-31' },
];

// SIEMPRE ordenamos por calificación, nunca por popularidad: no nos interesa
// lo que mucha gente mira, nos interesa lo que a la gente le pareció bueno.
//
// El truco son los tres umbrales de votos. Con vote_average.desc, el umbral
// define QUÉ TIPO de película sube al tope:
//   - 500 votos: los consensos grandes (el buen cine que ya todos validaron)
//   - 120 votos: la franja media, buena y menos transitada
//   -  25 votos: joyas de MUBI, cine clásico y no-anglo que nunca junta votos
// Sin el escalón de abajo, todo el catálogo de MUBI queda afuera por no llegar
// a los umbrales de una plataforma masiva.
const CRITERIOS = [
  { sort: 'vote_average.desc', votos_min: 500, paginas: 4 },
  { sort: 'vote_average.desc', votos_min: 120, paginas: 4 },
  { sort: 'vote_average.desc', votos_min: 25,  paginas: 3 },
];

// ---------------------------------------------------------------- descubrir

const candidatos = new Map(); // tmdb_id -> { origenes: Set }

async function descubrir() {
  const combos = Object.entries(SERVICIOS).length * DECADAS.length * CRITERIOS.length;
  let hechos = 0;

  for (const [claveServicio, servicio] of Object.entries(SERVICIOS)) {
    for (const decada of DECADAS) {
      for (const criterio of CRITERIOS) {
        for (let pagina = 1; pagina <= criterio.paginas; pagina++) {
          const datos = await get('/discover/movie', {
            language: IDIOMA,
            watch_region: WATCH_REGION,
            with_watch_providers: servicio.tmdb_id,
            with_watch_monetization_types: TIPO_DISPONIBILIDAD,
            'primary_release_date.gte': decada.desde,
            'primary_release_date.lte': decada.hasta,
            'vote_count.gte': criterio.votos_min,
            sort_by: criterio.sort,
            include_adult: false,
            page: pagina,
          });

          for (const p of datos.results ?? []) {
            if (!candidatos.has(p.id)) candidatos.set(p.id, { origenes: new Set() });
            candidatos.get(p.id).origenes.add(`${claveServicio}:${decada.id}`);
          }

          // Si esta combinación tiene menos páginas que las pedidas, cortamos.
          if (pagina >= (datos.total_pages ?? 1)) break;
        }
        hechos++;
        process.stdout.write(
          `\r  descubriendo... ${hechos}/${combos} combinaciones · ${candidatos.size} candidatas`
        );
      }
    }
  }
  console.log();
}

// ------------------------------------------------------------------ detalle

/** Mapea provider IDs de TMDb a nuestras claves de servicio. */
const POR_ID = new Map(Object.entries(SERVICIOS).map(([k, s]) => [s.tmdb_id, k]));

function extraerProveedores(bloque) {
  const region = bloque?.results?.[WATCH_REGION];
  const incluidas = region?.[TIPO_DISPONIBILIDAD] ?? [];
  const claves = new Set();
  for (const p of incluidas) {
    const clave = POR_ID.get(p.provider_id);
    if (clave) claves.add(clave);
  }
  return [...claves];
}

function normalizar(d) {
  const director = (d.credits?.crew ?? []).find((c) => c.job === 'Director');
  const anio = d.release_date ? Number(d.release_date.slice(0, 4)) : null;

  return {
    tmdb_id: d.id,
    titulo: d.title,
    titulo_original: d.original_title,
    anio,
    paises: (d.production_countries ?? []).map((c) => c.iso_3166_1),
    idioma: d.original_language,
    duracion: d.runtime || null,
    generos: (d.genres ?? []).map((g) => g.name),
    director: director?.name ?? null,
    sinopsis: d.overview || null,
    poster: d.poster_path || null,
    rating: d.vote_average ?? null,
    votos: d.vote_count ?? 0,
    providers: extraerProveedores(d['watch/providers']),
  };
}

async function bajarDetalles(ids) {
  const peliculas = [];
  let hechos = 0;

  for (const id of ids) {
    try {
      const d = await get(`/movie/${id}`, {
        language: IDIOMA,
        append_to_response: 'credits,watch/providers',
      });
      peliculas.push(normalizar(d));
    } catch (err) {
      console.error(`\n  aviso: falló ${id} — ${err.message}`);
    }
    hechos++;
    if (hechos % 25 === 0 || hechos === ids.length) {
      process.stdout.write(`\r  bajando detalle... ${hechos}/${ids.length}`);
    }
  }
  console.log();
  return peliculas;
}

// -------------------------------------------------------------------- main

console.log(`\n=== ETAPA 1a: descubrir y bajar (${WATCH_REGION}) ===\n`);
console.log(`Servicios: ${Object.values(SERVICIOS).map((s) => s.nombre).join(', ')}`);
console.log(`Décadas: ${DECADAS.length} · Criterios: ${CRITERIOS.length}\n`);

const t0 = Date.now();
await descubrir();

const ids = [...candidatos.keys()];
console.log(`\n${ids.length} candidatas únicas. Bajando detalle...\n`);

const peliculas = await bajarDetalles(ids);

// Descartamos acá lo que perdió disponibilidad entre el discover y el detalle,
// o lo que no tiene datos mínimos para etiquetar después.
const utiles = peliculas.filter(
  (p) => p.providers.length > 0 && p.sinopsis && p.anio && p.titulo
);

await mkdir('data/raw', { recursive: true });
await writeFile('data/raw/peliculas.json', JSON.stringify(utiles, null, 2), 'utf8');

// ------------------------------------------------------------------ reporte

const porServicio = {};
for (const clave of Object.keys(SERVICIOS)) porServicio[clave] = 0;
for (const p of utiles) for (const s of p.providers) porServicio[s]++;

const porDecada = {};
for (const p of utiles) {
  const d = p.anio < 1970 ? 'clasico' : `${Math.floor(p.anio / 10) * 10}s`;
  porDecada[d] = (porDecada[d] ?? 0) + 1;
}

console.log(`\n=== RESULTADO ===\n`);
console.log(`Candidatas descubiertas: ${ids.length}`);
console.log(`Con detalle y disponibilidad vigente: ${utiles.length}`);
console.log(`Descartadas (sin providers/sinopsis/año): ${peliculas.length - utiles.length}\n`);

console.log('Por servicio (una película puede estar en varios):');
for (const [clave, n] of Object.entries(porServicio).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${SERVICIOS[clave].nombre.padEnd(14)} ${n}`);
}

console.log('\nPor década:');
for (const [d, n] of Object.entries(porDecada).sort()) {
  console.log(`  ${d.padEnd(14)} ${n}`);
}

console.log(`\nGuardado en data/raw/peliculas.json`);
console.log(`Tiempo: ${((Date.now() - t0) / 1000 / 60).toFixed(1)} min\n`);
