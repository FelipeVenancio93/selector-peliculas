/**
 * MOTOR DEL SELECTOR — módulo puro.
 *
 * Sin DOM, sin fetch, sin localStorage. Recibe datos, devuelve datos.
 * Así se puede correr y testear desde Node sin navegador (scripts/test_engine.js).
 *
 * Cero llamadas a IA: todo es aritmética sobre los atributos ya etiquetados.
 */

// ---------------------------------------------------------------- aleatorio

/** RNG con semilla, para que los tests sean reproducibles. */
export function crearRng(semilla = Date.now()) {
  let a = semilla >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mezclar(lista, rng) {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

// ----------------------------------------------------------------- filtros

/** Se queda solo con lo que el usuario puede ver. */
export function filtrarPorServicios(catalogo, servicios) {
  if (!servicios?.length) return catalogo;
  const set = new Set(servicios);
  return catalogo.filter((p) => p.providers.some((s) => set.has(s)));
}

/**
 * Filtros opcionales previos a la ruleta.
 * @param {object} f  { decadas?, paises?, generos?, duracionMax?, anioDesde?, anioHasta? }
 */
export function aplicarFiltros(catalogo, f = {}) {
  return catalogo.filter((p) => {
    if (f.anioDesde && p.anio < f.anioDesde) return false;
    if (f.anioHasta && p.anio > f.anioHasta) return false;
    if (f.duracionMax && p.duracion > f.duracionMax) return false;
    if (f.decadas?.length && !f.decadas.includes(decadaDe(p.anio))) return false;
    if (f.paises?.length && !p.paises.some((c) => f.paises.includes(c))) return false;
    if (f.generos?.length && !p.generos.some((g) => f.generos.includes(g))) return false;
    return true;
  });
}

export function decadaDe(anio) {
  return anio < 1970 ? 'clasico' : `${Math.floor(anio / 10) * 10}s`;
}

// --------------------------------------------------------------- muestreo

/**
 * Muestra aleatoria penalizando lo que el usuario ya vio o descartó.
 * No filtra duro: una película descartada hace mucho puede volver a aparecer.
 *
 * @param {object} historial  { vistas: Set|Array, descartadas: Set|Array, mostradas: Set|Array }
 */
export function muestrear(catalogo, n = 30, historial = {}, rng = Math.random) {
  const vistas = new Set(historial.vistas ?? []);
  const descartadas = new Set(historial.descartadas ?? []);
  const mostradas = new Set(historial.mostradas ?? []);

  // "Ya la vi" y "no me interesa" son decisiones explícitas: se excluyen.
  // "Ya te la mostré" es solo fatiga: se penaliza, no se excluye.
  const elegibles = catalogo.filter(
    (p) => !vistas.has(p.tmdb_id) && !descartadas.has(p.tmdb_id)
  );

  if (elegibles.length <= n) return mezclar(elegibles, rng);

  const frescas = elegibles.filter((p) => !mostradas.has(p.tmdb_id));
  const repetidas = elegibles.filter((p) => mostradas.has(p.tmdb_id));

  const pool = mezclar(frescas, rng).slice(0, n);
  if (pool.length < n) {
    pool.push(...mezclar(repetidas, rng).slice(0, n - pool.length));
  }
  return pool;
}

// --------------------------------------------------------------- scoring

const MATCH_PRIMARIO = 100;
const MATCH_SECUNDARIO = 70;
const SIN_MATCH = 0;
const NEUTRO = 50;

/**
 * Qué tan bien encaja una película con una opción de respuesta. 0-100.
 * Blando por diseño: nunca descalifica, solo ordena.
 */
export function puntuarOpcion(pelicula, opcion) {
  const ejes = opcion.ejes ?? {};
  const cats = opcion.cats ?? {};
  const pesos = opcion.pesos ?? {};

  let suma = 0;
  let pesoTotal = 0;

  for (const [eje, objetivo] of Object.entries(ejes)) {
    const valor = pelicula[eje];
    if (typeof valor !== 'number') continue;
    const peso = pesos[eje] ?? 1;
    suma += peso * (100 - Math.abs(valor - objetivo));
    pesoTotal += peso;
  }

  for (const [campo, aceptables] of Object.entries(cats)) {
    const valor = pelicula[campo];
    if (valor == null) continue;
    const peso = pesos[campo] ?? 1;
    const posicion = aceptables.indexOf(valor);
    const puntaje =
      posicion === 0 ? MATCH_PRIMARIO : posicion > 0 ? MATCH_SECUNDARIO : SIN_MATCH;
    suma += peso * puntaje;
    pesoTotal += peso;
  }

  // Opción sin perfil = "me da igual": no mueve el ranking.
  return pesoTotal === 0 ? NEUTRO : suma / pesoTotal;
}

/**
 * Puntaje de una película frente a las respuestas de VARIAS personas.
 *
 * El criterio no es promediar. Promediar produce el compromiso clásico que no
 * le gusta a nadie: una película que a uno le encanta y al otro le repugna
 * saca lo mismo que una tibia para los dos, y la tibia al menos no arruina
 * la noche. Acá pesa más el que peor la pasa ("least misery"), con el promedio
 * como desempate para que entre dos que nadie odia gane la que más suma.
 */
const PESO_PEOR = 0.7;

export function puntuarConjunto(pelicula, opciones) {
  const puntajes = opciones.map((o) => puntuarOpcion(pelicula, o));
  if (puntajes.length === 1) return puntajes[0];

  const peor = Math.min(...puntajes);
  const promedio = puntajes.reduce((a, b) => a + b, 0) / puntajes.length;
  return PESO_PEOR * peor + (1 - PESO_PEOR) * promedio;
}

/**
 * ¿Le cerró a todos? Marca las finalistas de consenso.
 *
 * Se mide por PERSONA, promediando sus propias respuestas — no exigiendo que
 * cada respuesta suelta supere el umbral. Con 3 rondas × 2 personas eso último
 * pedía que las 6 dieran alto y casi nunca se cumplía (11% de las sesiones),
 * lo que hacía inútil el distintivo.
 */
// Calibrado con 1.200 tarjetas simuladas de gustos INDEPENDIENTES (el peor
// caso): 70 marca ~24% de las finalistas. Bajarlo a 62 marcaba el 53% y el
// distintivo dejaba de significar nada; subirlo a 78 lo volvía inalcanzable (7%).
// Dos personas reales correlacionan más, así que en uso va a saltar más seguido.
const UMBRAL_COINCIDENCIA = 70;

export function hayCoincidencia(pelicula, respuestas) {
  if (!respuestas.length) return false;
  const cantidad = (respuestas[0].opciones ?? [respuestas[0].opcion]).length;
  if (cantidad < 2) return false;

  for (let persona = 0; persona < cantidad; persona++) {
    const suyas = respuestas.map((r) => (r.opciones ?? [r.opcion])[persona]).filter(Boolean);
    const promedio = suyas.reduce((a, o) => a + puntuarOpcion(pelicula, o), 0) / suyas.length;
    if (promedio < UMBRAL_COINCIDENCIA) return false;
  }
  return true;
}

/** Índice de la opción que mejor le calza a esta película. */
function mejorOpcion(pelicula, pregunta) {
  let mejor = 0;
  let mejorPuntaje = -Infinity;
  pregunta.opciones.forEach((o, i) => {
    const p = puntuarOpcion(pelicula, o);
    if (p > mejorPuntaje) {
      mejorPuntaje = p;
      mejor = i;
    }
  });
  return mejor;
}

// ------------------------------------------------------ elección de pregunta

/**
 * Entropía normalizada (0-1) de cómo esta pregunta parte el pool.
 *
 * 1 = reparte perfectamente parejo entre sus opciones → máxima información.
 * 0 = todas las películas caen en la misma opción → la pregunta no sirve para nada.
 *
 * Esto es lo que evita el problema del banco de preguntas al azar: preguntarte
 * "¿querés algo del espacio?" cuando en el pool no hay una sola película espacial.
 */
export function evaluarPregunta(pool, pregunta) {
  if (!pool.length) return 0;

  const conteos = new Array(pregunta.opciones.length).fill(0);
  for (const p of pool) conteos[mejorOpcion(p, pregunta)]++;

  let entropia = 0;
  for (const c of conteos) {
    if (c === 0) continue;
    const prob = c / pool.length;
    entropia -= prob * Math.log2(prob);
  }
  const maxima = Math.log2(pregunta.opciones.length);
  return maxima > 0 ? entropia / maxima : 0;
}

/**
 * Elige la próxima pregunta: la que mejor parte el pool actual.
 *
 * Sortea entre las mejores en vez de tomar siempre la #1, para que dos sesiones
 * con pools parecidos no hagan exactamente las mismas preguntas.
 */
export function elegirPregunta(pool, preguntas, usadas = [], rng = Math.random) {
  const idsUsados = new Set(usadas.map((q) => q.id ?? q));
  const familiasUsadas = new Set(usadas.map((q) => q.familia).filter(Boolean));

  let candidatas = preguntas.filter((q) => !idsUsados.has(q.id));
  if (!candidatas.length) return null;

  // Evitamos repetir familia; si no queda otra, la permitimos.
  const otrasFamilias = candidatas.filter((q) => !familiasUsadas.has(q.familia));
  if (otrasFamilias.length) candidatas = otrasFamilias;

  const evaluadas = candidatas
    .map((q) => ({ pregunta: q, entropia: evaluarPregunta(pool, q) }))
    .sort((a, b) => b.entropia - a.entropia);

  // Una pregunta que no parte nada no aporta información; la salteamos salvo
  // que sea lo único que queda.
  const utiles = evaluadas.filter((e) => e.entropia > 0.15);
  const ranking = utiles.length ? utiles : evaluadas;

  // Se sortea entre TODAS las que parten casi igual de bien, no entre las 3
  // primeras. Con un pool grande hay decenas de preguntas con entropía ~0,99:
  // quedarse con el podio fijo hacía que la primera pregunta fuera casi siempre
  // la misma (3 distintas en 600 sesiones). Si varias empatan en información,
  // no hay razón para preferir una.
  const MARGEN = 0.04;
  const corte = ranking[0].entropia - MARGEN;
  const finalistas = ranking.filter((e) => e.entropia >= corte);
  const elegibles = finalistas.length >= 3 ? finalistas : ranking.slice(0, 3);

  return elegibles[Math.floor(rng() * elegibles.length)].pregunta;
}

// ----------------------------------------------------------------- podado

/**
 * Ordena por afinidad y se queda con las mejores n.
 * @param {object|object[]} opciones  una opción, o varias (una por persona).
 */
export function podar(pool, opciones, n) {
  const lista = Array.isArray(opciones) ? opciones : [opciones];
  return [...pool]
    .map((p) => ({ p, s: puntuarConjunto(p, lista) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.p);
}

// ------------------------------------------------------------ explicación

const FRASES_EJES = {
  ritmo: { alto: 'no afloja un segundo', bajo: 'se toma su tiempo' },
  luz: { alto: 'está bañada de luz', bajo: 'transcurre casi toda en penumbra' },
  dialogo: { alto: 'no paran de hablar', bajo: 'cuenta más con imágenes que con palabras' },
  peso_emocional: { alto: 'pega fuerte', bajo: 'es liviana de llevar' },
  exigencia: { alto: 'pide que le prestes atención', bajo: 'se deja ver sin esfuerzo' },
  humor: { alto: 'te va a hacer reír', bajo: 'no viene a hacer chistes' },
  tension: { alto: 'no te suelta', bajo: 'es tranquila' },
  fantasia: { alto: 'inventa sus propias reglas', bajo: 'podría pasar mañana' },
  escala: { alto: 'es enorme', bajo: 'es de mundo chico' },
  romance: { alto: 'el amor está en el centro', bajo: 'acá no hay romance' },
  violencia: { alto: 'no esquiva la violencia', bajo: 'no tiene sangre' },
  nostalgia: { alto: 'huele a otro tiempo', bajo: 'se siente de ahora' },
};

const FRASES_CATS = {
  escenario: {
    urbano: 'pasa en la ciudad', suburbano: 'pasa en las afueras', rural: 'pasa en el campo',
    naturaleza_salvaje: 'pasa a la intemperie', interior_cerrado: 'no sale de cuatro paredes',
    mar: 'pasa junto al agua', desierto: 'pasa en el desierto', nieve: 'pasa en la nieve',
    espacio: 'pasa fuera de este planeta', carretera: 'pasa en la ruta',
  },
  clima_visual: {
    calido: 'tiene temperatura cálida', frio: 'es de clima frío',
    lluvioso: 'está siempre mojada', arido: 'es seca y polvorienta', neutro: '',
  },
  epoca: {
    pasado_remoto: 'transcurre hace mucho', siglo_xx: 'transcurre en el siglo pasado',
    presente: 'transcurre ahora', futuro_cercano: 'transcurre en un futuro cercano',
    futuro_lejano: 'transcurre en un futuro lejano', atemporal: 'no tiene época',
  },
  musica: {
    orquestal: 'tiene música orquestal', electronica: 'suena electrónica',
    rock_pop: 'tiene guitarras', jazz_blues: 'suena a jazz',
    folk_tradicional: 'tiene música tradicional', hiphop: 'suena hip hop',
    casi_sin_musica: 'casi no tiene música',
  },
  protagonista: {
    solitario: 'sigue a una persona sola', duo: 'es cosa de dos',
    grupo: 'sigue a un grupo', familia: 'es una historia de familia',
    antiheroe: 'el protagonista no es buena gente', ensamble_coral: 'cruza muchas historias',
  },
  sabor_final: {
    luminoso: 'termina bien', agridulce: 'te deja un nudo lindo',
    amargo: 'no termina bien', ambiguo: 'te deja pensando',
    catartico: 'duele pero libera',
  },
  paleta: {
    saturada: 'tiene colores fuertes', desaturada: 'es de colores lavados',
    blanco_y_negro: 'es en blanco y negro', contrastada: 'juega con sombras duras',
    pastel: 'tiene tonos suaves',
  },
};

/**
 * Una línea de "por qué esta película". Sin IA: busca qué dimensión de las
 * respondidas es la que MÁS fuerte encaja con esta película y la traduce.
 *
 * @param {Set<string>} yaDichas  frases ya usadas en otras tarjetas de la misma
 *   pantalla. Sin esto, dos finalistas que coinciden en el mismo eje muestran
 *   el mismo texto y la explicación pierde todo el valor (pasaba en el 42% de
 *   las sesiones). Se penalizan, no se prohíben: si es lo único cierto sobre
 *   esta película, se repite antes que caer en la frase genérica.
 */
export function explicar(pelicula, respuestas, yaDichas = new Set()) {
  const candidatas = [];

  // En modo dos personas cada respuesta trae varias opciones; se explican todas.
  const todasLasOpciones = respuestas.flatMap((r) => r.opciones ?? [r.opcion]);

  for (const opcion of todasLasOpciones) {
    for (const [eje, objetivo] of Object.entries(opcion.ejes ?? {})) {
      const valor = pelicula[eje];
      if (typeof valor !== 'number' || !FRASES_EJES[eje]) continue;
      // Solo explicamos extremos: "ritmo medio" no le dice nada a nadie.
      if (objetivo > 65 && valor > 65) {
        candidatas.push({ fuerza: valor, texto: FRASES_EJES[eje].alto });
      } else if (objetivo < 35 && valor < 35) {
        candidatas.push({ fuerza: 100 - valor, texto: FRASES_EJES[eje].bajo });
      }
    }
    for (const [campo, aceptables] of Object.entries(opcion.cats ?? {})) {
      const frase = FRASES_CATS[campo]?.[pelicula[campo]];
      if (frase && aceptables.includes(pelicula[campo])) {
        candidatas.push({ fuerza: aceptables[0] === pelicula[campo] ? 95 : 80, texto: frase });
      }
    }
  }

  // Segunda fuente: los rasgos más marcados de la película, aunque no se hayan
  // preguntado. Sin esto el vocabulario se limita a las ~6 dimensiones que
  // tocaron las 3 respuestas, y las tarjetas terminan diciendo todas lo mismo.
  // Van con fuerza menor: primero lo que pediste, después lo que la define.
  for (const [eje, frases] of Object.entries(FRASES_EJES)) {
    const valor = pelicula[eje];
    if (typeof valor !== 'number') continue;
    if (valor >= 85) candidatas.push({ fuerza: valor - 35, texto: frases.alto });
    else if (valor <= 15) candidatas.push({ fuerza: 65 - valor, texto: frases.bajo });
  }

  if (!candidatas.length) return 'Encaja con lo que pediste.';

  // Alta a propósito: repetir una frase entre dos tarjetas es peor que decir
  // algo menos contundente pero distinto.
  const PENALIDAD_REPETIDA = 200;

  const vistas = new Set();
  const top = candidatas
    .map((c) => ({ ...c, fuerza: yaDichas.has(c.texto) ? c.fuerza - PENALIDAD_REPETIDA : c.fuerza }))
    .sort((a, b) => b.fuerza - a.fuerza)
    .filter((c) => (vistas.has(c.texto) ? false : vistas.add(c.texto)))
    .slice(0, 2)
    .map((c) => c.texto);

  for (const t of top) yaDichas.add(t);

  const frase = top.length === 2 ? `${top[0]} y ${top[1]}` : top[0];
  return frase.charAt(0).toUpperCase() + frase.slice(1) + '.';
}

// ------------------------------------------------------------- orquestador

export const RONDAS = [12, 6, 3]; // tamaño del pool después de cada respuesta

// ═══════════════════════════════════════════════════ estrategia AFINIDAD ═══
//
// La alternativa a la ruleta: en vez de muestrear 30 al azar y podar, compite
// TODO el catálogo disponible. Se hacen más preguntas, se va acumulando el
// puntaje de cada película, y al final ganan las 3 de mayor afinidad.
//
// Ventaja: devuelve la mejor coincidencia real, no la mejor de 30 sorteadas.
// Costo: dos sesiones con respuestas parecidas devuelven lo mismo — la sorpresa
// del zapping se pierde. Por eso conviven las dos estrategias.

export const RONDAS_AFINIDAD = 5;

// Las preguntas se eligen midiendo entropía sobre las mejores N acumuladas,
// no sobre las 800. Sin esto la pregunta 2 se elegiría contra el mismo pool
// que la 1 y dejaría de adaptarse a lo que venís respondiendo.
const ATENCION = 120;

/** Reparte las 3 finalistas rompiendo empates al azar. */
function top3ConDesempate(ordenadas, puntaje, rng) {
  const elegidas = [];
  let i = 0;
  while (elegidas.length < 3 && i < ordenadas.length) {
    const valor = puntaje(ordenadas[i]);
    const grupo = [];
    while (i < ordenadas.length && puntaje(ordenadas[i]) === valor) grupo.push(ordenadas[i++]);

    // El grupo entra completo, o se sortea quién ocupa los lugares que quedan.
    const lugares = 3 - elegidas.length;
    elegidas.push(...(grupo.length <= lugares ? grupo : mezclar(grupo, rng).slice(0, lugares)));
  }
  return elegidas;
}

export function crearSesionAfinidad({
  catalogo,
  preguntas,
  servicios,
  filtros,
  historial = {},
  semilla,
  personas = 1,
  rondas = RONDAS_AFINIDAD,
}) {
  const rng = semilla != null ? crearRng(semilla) : Math.random;

  const vistas = new Set(historial.vistas ?? []);
  const descartadas = new Set(historial.descartadas ?? []);

  // Compite todo lo disponible, menos lo que ya descartaste explícitamente.
  const universo = aplicarFiltros(filtrarPorServicios(catalogo, servicios), filtros).filter(
    (p) => !vistas.has(p.id) && !descartadas.has(p.id)
  );

  const acumulado = new Map(universo.map((p) => [p.id, 0]));
  const respuestas = [];
  let ronda = 0;

  const ordenadas = () =>
    [...universo].sort((a, b) => acumulado.get(b.id) - acumulado.get(a.id));

  return {
    get universo() { return universo; },
    get pool() { return ordenadas().slice(0, ATENCION); },
    get respuestas() { return respuestas; },
    get ronda() { return ronda; },
    get rondas() { return rondas; },
    get personas() { return personas; },
    get terminada() { return ronda >= rondas; },

    proximaPregunta() {
      if (this.terminada) return null;
      const atencion = ronda === 0 ? universo : ordenadas().slice(0, ATENCION);
      return elegirPregunta(atencion, preguntas, respuestas.map((r) => r.pregunta), rng);
    },

    responder(pregunta, indices) {
      const lista = Array.isArray(indices) ? indices : [indices];
      const opciones = lista.map((i) => pregunta.opciones[i]);
      respuestas.push({ pregunta, opciones, opcion: opciones[0] });

      // Nadie se elimina: solo suma. Una película que falló una pregunta puede
      // recuperarse si acierta las otras cuatro.
      for (const p of universo) {
        acumulado.set(p.id, acumulado.get(p.id) + puntuarConjunto(p, opciones));
      }
      ronda++;
      return universo;
    },

    finalistas() {
      const puntaje = (p) => Math.round(acumulado.get(p.id) * 100) / 100;
      const tres = top3ConDesempate(ordenadas(), puntaje, rng);
      const yaDichas = new Set();
      return tres.map((p) => ({
        ...p,
        afinidad: Math.round(acumulado.get(p.id) / Math.max(1, respuestas.length)),
        porque: explicar(p, respuestas, yaDichas),
        coincidencia: personas > 1 && hayCoincidencia(p, respuestas),
      }));
    },
  };
}

/**
 * Crea una sesión. La UI llama a `responder()` una vez por ronda.
 */
export function crearSesion({
  catalogo,
  preguntas,
  servicios,
  filtros,
  historial,
  semilla,
  personas = 1,
}) {
  const rng = semilla != null ? crearRng(semilla) : Math.random;

  let pool = muestrear(
    aplicarFiltros(filtrarPorServicios(catalogo, servicios), filtros),
    30,
    historial,
    rng
  );

  const respuestas = [];
  let ronda = 0;

  return {
    get pool() { return pool; },
    get respuestas() { return respuestas; },
    get ronda() { return ronda; },
    get personas() { return personas; },
    get terminada() { return ronda >= RONDAS.length || pool.length <= 3; },

    proximaPregunta() {
      if (this.terminada) return null;
      return elegirPregunta(pool, preguntas, respuestas.map((r) => r.pregunta), rng);
    },

    /**
     * @param {number|number[]} indices  un índice, o uno por persona.
     *   La misma pregunta la contestan las dos personas antes de podar.
     */
    responder(pregunta, indices) {
      const lista = Array.isArray(indices) ? indices : [indices];
      const opciones = lista.map((i) => pregunta.opciones[i]);
      respuestas.push({ pregunta, opciones, opcion: opciones[0] });
      pool = podar(pool, opciones, RONDAS[ronda]);
      ronda++;
      return pool;
    },

    finalistas() {
      // El Set compartido hace que las tres tarjetas destaquen cosas distintas.
      const yaDichas = new Set();
      return pool.slice(0, 3).map((p) => ({
        ...p,
        porque: explicar(p, respuestas, yaDichas),
        coincidencia: personas > 1 && hayCoincidencia(p, respuestas),
      }));
    },
  };
}
