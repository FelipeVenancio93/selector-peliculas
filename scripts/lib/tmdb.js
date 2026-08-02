/**
 * Cliente de TMDb: auth v4 (Bearer), rate limiting, reintentos y cache en disco.
 * Solo se usa en build-time. Nunca llega al navegador.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import 'dotenv/config';

const BASE = 'https://api.themoviedb.org/3';
const CACHE_DIR = path.resolve('data/raw/cache');

export const WATCH_REGION = process.env.WATCH_REGION || 'AR';

function token() {
  const t = process.env.TMDB_API_KEY;
  if (!t) throw new Error('Falta TMDB_API_KEY en .env');
  return t;
}

/** Espaciado mínimo entre requests. TMDb tolera ~50/s; vamos tranquilos. */
let ultimaLlamada = 0;
const MS_ENTRE_LLAMADAS = 30;

async function esperarTurno() {
  const ahora = Date.now();
  const espera = MS_ENTRE_LLAMADAS - (ahora - ultimaLlamada);
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  ultimaLlamada = Date.now();
}

/**
 * Nombre de archivo de cache.
 *
 * OJO: no truncar la clave. Las URLs de /discover son largas y los parámetros
 * que las distinguen (vote_count.gte, sort_by, page) están AL FINAL — truncar
 * hacía que las 70 combinaciones × 11 páginas colapsaran al mismo archivo.
 * Prefijo legible para poder inspeccionar la carpeta + hash del querystring
 * completo para garantizar unicidad.
 */
function claveCache(ruta, params) {
  const qs = new URLSearchParams(
    Object.entries(params).sort(([a], [b]) => a.localeCompare(b)) // orden estable
  ).toString();
  const completo = `${ruta}${qs ? `?${qs}` : ''}`;
  const hash = createHash('sha1').update(completo).digest('hex').slice(0, 16);
  const prefijo = ruta.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40);
  return `${prefijo}_${hash}`;
}

/**
 * GET a TMDb con cache en disco.
 * @param {string} ruta      p.ej. '/movie/550'
 * @param {object} params    query params
 * @param {object} opciones  { cache: boolean } — cache:false para endpoints volátiles
 */
export async function get(ruta, params = {}, { cache = true } = {}) {
  const archivo = path.join(CACHE_DIR, `${claveCache(ruta, params)}.json`);

  if (cache && existsSync(archivo)) {
    return JSON.parse(await readFile(archivo, 'utf8'));
  }

  const url = new URL(BASE + ruta);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  let ultimoError;
  for (let intento = 0; intento < 4; intento++) {
    await esperarTurno();
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token()}`, accept: 'application/json' },
      });

      if (res.status === 429) {
        const espera = Number(res.headers.get('retry-after') || 2) * 1000;
        await new Promise((r) => setTimeout(r, espera));
        continue;
      }
      if (!res.ok) {
        throw new Error(`TMDb ${res.status} en ${ruta}: ${(await res.text()).slice(0, 200)}`);
      }

      const datos = await res.json();
      if (cache) {
        await mkdir(CACHE_DIR, { recursive: true });
        await writeFile(archivo, JSON.stringify(datos), 'utf8');
      }
      return datos;
    } catch (err) {
      ultimoError = err;
      // Errores 4xx no se reintentan: no van a mejorar solos.
      if (/TMDb 4(0[013]|04)/.test(err.message)) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** intento));
    }
  }
  throw ultimoError;
}

/** Lista de proveedores de streaming disponibles en la región. */
export async function proveedoresDisponibles(region = WATCH_REGION) {
  const { results } = await get('/watch/providers/movie', { watch_region: region });
  return results
    .map((p) => ({
      id: p.provider_id,
      nombre: p.provider_name,
      prioridad: p.display_priorities?.[region] ?? p.display_priority ?? 999,
    }))
    .sort((a, b) => a.prioridad - b.prioridad);
}

/** Chequeo rápido de credenciales. Devuelve true o lanza. */
export async function verificarCredenciales() {
  await get('/configuration', {}, { cache: false });
  return true;
}
