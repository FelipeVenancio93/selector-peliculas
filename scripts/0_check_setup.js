/**
 * Verifica credenciales y resuelve los provider IDs reales de TMDb para la región.
 * Correr después de completar .env, antes de la Etapa 1.
 *
 *   npm run check
 */
import { verificarCredenciales, proveedoresDisponibles, WATCH_REGION } from './lib/tmdb.js';
import { SERVICIOS } from './lib/schema.js';

// Nombres tal como TMDb los reporta (varía: "HBO Max" vs "Max", "Amazon Prime Video"...).
// Buscamos por coincidencia parcial, insensible a mayúsculas.
const PATRONES = {
  netflix: [/^netflix$/i],
  disney: [/^disney\s*\+?$/i, /^disney plus$/i],
  max: [/^max$/i, /^hbo max$/i],
  prime: [/^amazon prime video$/i, /^prime video$/i],
  mubi: [/^mubi$/i],
  apple: [/^apple tv$/i, /^apple tv+$/i],
};

console.log(`\nRegión: ${WATCH_REGION}\n`);

process.stdout.write('Credenciales TMDb... ');
await verificarCredenciales();
console.log('OK\n');

const disponibles = await proveedoresDisponibles();
console.log(`TMDb reporta ${disponibles.length} proveedores de películas en ${WATCH_REGION}.\n`);

console.log('=== NUESTROS SERVICIOS ===\n');
const resueltos = {};
let hayProblemas = false;

for (const [clave, servicio] of Object.entries(SERVICIOS)) {
  const patrones = PATRONES[clave] ?? [];
  const match = disponibles.find((p) => patrones.some((re) => re.test(p.nombre)));

  if (!match) {
    console.log(`  ${servicio.nombre.padEnd(14)} NO ENCONTRADO en ${WATCH_REGION}`);
    hayProblemas = true;
    continue;
  }

  resueltos[clave] = match.id;
  const coincide = match.id === servicio.tmdb_id;
  const marca = coincide ? 'ok' : `CORREGIR (esquema dice ${servicio.tmdb_id})`;
  console.log(`  ${servicio.nombre.padEnd(14)} id=${String(match.id).padEnd(6)} "${match.nombre}"  ${marca}`);
  if (!coincide) hayProblemas = true;
}

console.log('\n=== TOP 25 PROVEEDORES DE LA REGIÓN ===\n');
for (const p of disponibles.slice(0, 25)) {
  console.log(`  ${String(p.id).padStart(5)}  ${p.nombre}`);
}

if (hayProblemas) {
  console.log('\nHay IDs para corregir en scripts/lib/schema.js. Valores resueltos:');
  console.log(JSON.stringify(resueltos, null, 2));
} else {
  console.log('\nTodos los IDs del esquema coinciden. Listo para la Etapa 1.');
}
console.log();
