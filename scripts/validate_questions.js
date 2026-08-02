/**
 * Valida questions/bank.json contra el esquema.
 *
 * Atrapa lo que es fácil equivocarse a mano: un eje escrito con tilde, un
 * campo categórico metido en "ejes", un valor de enum que no existe, un peso
 * apuntando a una dimensión que esa opción no usa.
 *
 * También reporta COBERTURA: qué dimensiones ninguna pregunta interroga. Una
 * dimensión sin preguntas es trabajo de etiquetado tirado a la basura.
 *
 *   npm run validate:questions
 */
import { readFile } from 'node:fs/promises';
import { EJES, CATEGORICOS, NOMBRES_EJES, NOMBRES_CATEGORICOS } from './lib/schema.js';

const banco = JSON.parse(await readFile('questions/bank.json', 'utf8'));
const preguntas = banco.preguntas ?? [];

const errores = [];
const avisos = [];
const usoEjes = Object.fromEntries(NOMBRES_EJES.map((e) => [e, 0]));
const usoCats = Object.fromEntries(NOMBRES_CATEGORICOS.map((c) => [c, 0]));
const porFamilia = {};
const ids = new Set();

for (const [i, p] of preguntas.entries()) {
  const donde = `pregunta[${i}] "${p.id ?? '(sin id)'}"`;

  if (!p.id) errores.push(`${donde}: falta id`);
  else if (ids.has(p.id)) errores.push(`${donde}: id duplicado`);
  else ids.add(p.id);

  if (!p.texto) errores.push(`${donde}: falta texto`);
  if (!p.texto_literal) errores.push(`${donde}: falta texto_literal (modo directo)`);
  if (p.texto && p.texto === p.texto_literal) {
    avisos.push(`${donde}: texto y texto_literal son idénticos — ¿se olvidó reescribirla?`);
  }
  if (!p.familia) errores.push(`${donde}: falta familia`);
  else porFamilia[p.familia] = (porFamilia[p.familia] ?? 0) + 1;

  const opciones = p.opciones ?? [];
  if (opciones.length < 2) {
    errores.push(`${donde}: necesita al menos 2 opciones, tiene ${opciones.length}`);
  }
  if (opciones.length > 4) {
    avisos.push(`${donde}: ${opciones.length} opciones — más de 4 satura en celular`);
  }

  let opcionesVacias = 0;

  for (const [j, o] of opciones.entries()) {
    const dondeOp = `${donde} opción[${j}] "${o.label ?? '?'}"`;
    if (!o.label) errores.push(`${dondeOp}: falta label`);
    if (!o.label_literal) errores.push(`${dondeOp}: falta label_literal (modo directo)`);

    const ejes = o.ejes ?? {};
    const cats = o.cats ?? {};
    const pesos = o.pesos ?? {};

    for (const [eje, valor] of Object.entries(ejes)) {
      if (!(eje in EJES)) {
        const esCategorico = eje in CATEGORICOS;
        errores.push(
          `${dondeOp}: "${eje}" no es un eje continuo` +
            (esCategorico ? ` — es categórico, va en "cats" con un array de valores` : '')
        );
        continue;
      }
      if (!Number.isFinite(valor) || valor < 0 || valor > 100) {
        errores.push(`${dondeOp}: ${eje} = ${JSON.stringify(valor)}, se esperaba 0-100`);
        continue;
      }
      usoEjes[eje]++;
    }

    for (const [campo, valores] of Object.entries(cats)) {
      if (!(campo in CATEGORICOS)) {
        const esEje = campo in EJES;
        errores.push(
          `${dondeOp}: "${campo}" no es un campo categórico` +
            (esEje ? ` — es un eje continuo, va en "ejes" con un número 0-100` : '')
        );
        continue;
      }
      if (!Array.isArray(valores) || valores.length === 0) {
        errores.push(`${dondeOp}: ${campo} debe ser un array no vacío de valores`);
        continue;
      }
      for (const v of valores) {
        if (!CATEGORICOS[campo].includes(v)) {
          errores.push(
            `${dondeOp}: ${campo} = "${v}" no existe. Válidos: ${CATEGORICOS[campo].join(', ')}`
          );
        }
      }
      usoCats[campo]++;
    }

    for (const [dim, peso] of Object.entries(pesos)) {
      if (!(dim in ejes) && !(dim in cats)) {
        errores.push(`${dondeOp}: peso para "${dim}", que esta opción no usa`);
      }
      if (!Number.isFinite(peso) || peso <= 0) {
        errores.push(`${dondeOp}: peso de "${dim}" = ${JSON.stringify(peso)}, se esperaba > 0`);
      }
    }

    if (Object.keys(ejes).length === 0 && Object.keys(cats).length === 0) {
      opcionesVacias++;
    }
  }

  // Una opción sin perfil es el "me da igual" — legítima, pero solo una por pregunta.
  if (opcionesVacias > 1) {
    errores.push(`${donde}: ${opcionesVacias} opciones sin perfil; solo se permite una ("me da igual")`);
  }
}

// -------------------------------------------------------------------- salida

console.log(`\n=== VALIDACIÓN DEL BANCO ===\n`);
console.log(`Preguntas: ${preguntas.length}`);
console.log(`Opciones totales: ${preguntas.reduce((a, p) => a + (p.opciones?.length ?? 0), 0)}`);

console.log(`\nPor familia:`);
for (const [f, n] of Object.entries(porFamilia).sort((a, b) => b[1] - a[1])) {
  console.log(`  ${f.padEnd(14)} ${n}`);
}

console.log(`\nCobertura de dimensiones (cuántas opciones apuntan a cada una):`);
const sinUso = [];
for (const [dim, n] of [...Object.entries(usoEjes), ...Object.entries(usoCats)].sort(
  (a, b) => b[1] - a[1]
)) {
  const marca = n === 0 ? '  ← SIN PREGUNTAS' : '';
  console.log(`  ${dim.padEnd(16)} ${String(n).padStart(3)}${marca}`);
  if (n === 0) sinUso.push(dim);
}

if (sinUso.length) {
  avisos.push(
    `${sinUso.length} dimensiones sin ninguna pregunta (${sinUso.join(', ')}): ` +
      `se etiquetan pero nunca se usan`
  );
}

if (avisos.length) {
  console.log(`\n--- AVISOS (${avisos.length}) ---`);
  for (const a of avisos) console.log(`  · ${a}`);
}

if (errores.length) {
  console.log(`\n--- ERRORES (${errores.length}) ---`);
  for (const e of errores) console.log(`  ✗ ${e}`);
  console.log();
  process.exit(1);
}

console.log(`\nSin errores.\n`);
