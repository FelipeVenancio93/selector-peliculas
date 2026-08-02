/**
 * ETAPA 2 — Etiquetar cada película con las 19 dimensiones.
 *
 * Este es el ÚNICO script que gasta plata. Por eso:
 *   - guarda incremental: si se corta, no se pierde lo hecho
 *   - nunca reetiqueta lo que ya está en data/enriched.json
 *   - --muestra=N para probar la calibración barato antes de largar las 800
 *   - reporta costo real en dólares, no estimado
 *
 *   node scripts/3_enrich_ai.js --muestra=30    # prueba
 *   npm run enrich                              # completo
 *   node scripts/3_enrich_ai.js --forzar        # reetiqueta todo (cuesta de nuevo)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import pLimit from 'p-limit';
import { construirRubrica, etiquetarLote, calcularCosto, MODELO } from './lib/anthropic.js';
import { validarAtributos } from './lib/schema.js';

const TAM_LOTE = 20;      // películas por request
const CONCURRENCIA = 4;   // requests en paralelo
const SALIDA = 'data/enriched.json';

const args = process.argv.slice(2);
const muestra = Number(args.find((a) => a.startsWith('--muestra='))?.split('=')[1] ?? 0);
const forzar = args.includes('--forzar');

// ---------------------------------------------------------------- entrada

const curadas = JSON.parse(await readFile('data/curated.json', 'utf8'));

let yaEtiquetadas = {};
if (existsSync(SALIDA) && !forzar) {
  const previo = JSON.parse(await readFile(SALIDA, 'utf8'));
  yaEtiquetadas = Object.fromEntries(previo.map((p) => [p.tmdb_id, p]));
}

let pendientes = curadas.filter((p) => !(p.tmdb_id in yaEtiquetadas));
if (muestra > 0) pendientes = pendientes.slice(0, muestra);

console.log(`\n=== ETAPA 2: etiquetar con ${MODELO} ===\n`);
console.log(`Curadas: ${curadas.length}`);
console.log(`Ya etiquetadas: ${Object.keys(yaEtiquetadas).length}`);
console.log(`Pendientes en esta corrida: ${pendientes.length}${muestra ? ` (muestra de ${muestra})` : ''}`);

if (pendientes.length === 0) {
  console.log('\nNada que hacer.\n');
  process.exit(0);
}

// ------------------------------------------------------------------ lotes

const lotes = [];
for (let i = 0; i < pendientes.length; i += TAM_LOTE) {
  lotes.push(pendientes.slice(i, i + TAM_LOTE));
}
console.log(`Lotes: ${lotes.length} de hasta ${TAM_LOTE} películas\n`);

const rubrica = construirRubrica();
const limite = pLimit(CONCURRENCIA);

const usoTotal = {
  input_tokens: 0,
  output_tokens: 0,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 0,
};
let completados = 0;
let invalidas = 0;
const fallidos = [];

// Guardado incremental: si se corta a mitad, lo hecho queda en disco.
async function guardar() {
  const todas = Object.values(yaEtiquetadas).sort((a, b) => a.tmdb_id - b.tmdb_id);
  await writeFile(SALIDA, JSON.stringify(todas, null, 2), 'utf8');
}

const t0 = Date.now();

await Promise.all(
  lotes.map((lote, indice) =>
    limite(async () => {
      try {
        const { peliculas, uso } = await etiquetarLote(lote, rubrica);

        for (const clave of Object.keys(usoTotal)) usoTotal[clave] += uso[clave] ?? 0;

        const esperados = new Set(lote.map((p) => p.tmdb_id));
        for (const attrs of peliculas) {
          if (!esperados.has(attrs.tmdb_id)) continue; // alucinó un id que no pedimos

          const errores = validarAtributos(attrs);
          if (errores.length) {
            invalidas++;
            console.warn(`\n  aviso: ${attrs.tmdb_id} inválida — ${errores[0]}`);
            continue;
          }
          yaEtiquetadas[attrs.tmdb_id] = attrs;
        }

        const faltantes = [...esperados].filter((id) => !(id in yaEtiquetadas));
        if (faltantes.length) fallidos.push(...faltantes);
      } catch (err) {
        console.error(`\n  ERROR lote ${indice}: ${err.message?.slice(0, 200)}`);
        fallidos.push(...lote.map((p) => p.tmdb_id));
      }

      completados++;
      await guardar();
      process.stdout.write(
        `\r  ${completados}/${lotes.length} lotes · ${Object.keys(yaEtiquetadas).length} etiquetadas · USD ${calcularCosto(usoTotal).toFixed(3)}`
      );
    })
  )
);

console.log('\n');

// ---------------------------------------------------------------- reporte

const costo = calcularCosto(usoTotal);
const minutos = (Date.now() - t0) / 1000 / 60;

console.log('=== RESULTADO ===\n');
console.log(`Etiquetadas en total: ${Object.keys(yaEtiquetadas).length} / ${curadas.length}`);
if (invalidas) console.log(`Rechazadas por schema inválido: ${invalidas}`);
if (fallidos.length) console.log(`Sin etiquetar (reintentar corriendo de nuevo): ${fallidos.length}`);

console.log(`\nTokens:`);
console.log(`  entrada:          ${usoTotal.input_tokens.toLocaleString()}`);
console.log(`  salida:           ${usoTotal.output_tokens.toLocaleString()}`);
console.log(`  cache escritura:  ${usoTotal.cache_creation_input_tokens.toLocaleString()}`);
console.log(`  cache lectura:    ${usoTotal.cache_read_input_tokens.toLocaleString()}  (¡lo barato!)`);

console.log(`\nCosto de esta corrida: USD ${costo.toFixed(3)}`);
if (muestra > 0) {
  const proyectado = (costo / pendientes.length) * (curadas.length - Object.keys(yaEtiquetadas).length);
  console.log(`Proyección para las ${curadas.length - Object.keys(yaEtiquetadas).length} restantes: USD ${proyectado.toFixed(2)}`);
}
console.log(`Tiempo: ${minutos.toFixed(1)} min`);
console.log(`\nGuardado en ${SALIDA}\n`);
