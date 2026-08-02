/**
 * Fuente única de verdad del esquema de atributos.
 *
 * Lo consumen:
 *   - scripts/3_enrich_ai.js   (construye el JSON Schema para structured outputs)
 *   - scripts/validate_questions.js (valida que los perfiles del banco existan)
 *   - app/js/engine.js         (scoring)
 *
 * Si cambia una dimensión, cambia acá y en ningún otro lado.
 */

/** Ejes continuos 0-100. `bajo` y `alto` son las etiquetas que ve el modelo al etiquetar. */
export const EJES = {
  ritmo:          { bajo: 'contemplativo, lento, deja respirar', alto: 'frenético, no para nunca' },
  luz:            { bajo: 'oscura, nocturna, sombras',           alto: 'luminosa, soleada, clara' },
  dialogo:        { bajo: 'silenciosa, cuenta con imágenes',     alto: 'verborrágica, hablan sin parar' },
  peso_emocional: { bajo: 'liviana, no te deja marca',           alto: 'demoledora, te deja pensando días' },
  exigencia:      { bajo: 'se ve en piloto automático',          alto: 'exige atención total, si te distraés la perdés' },
  humor:          { bajo: 'sin una sola risa',                   alto: 'comedia pura' },
  tension:        { bajo: 'relajada, ninguna angustia',          alto: 'angustiante, no te suelta' },
  fantasia:       { bajo: 'realista, podría pasar mañana',       alto: 'fantástica o muy estilizada' },
  escala:         { bajo: 'íntima, pocos personajes, un lugar',  alto: 'épica, muchos personajes, gran escala' },
  romance:        { bajo: 'el romance no aparece',               alto: 'el romance es el centro' },
  violencia:      { bajo: 'ninguna violencia',                   alto: 'violencia extrema y explícita' },
  nostalgia:      { bajo: 'contemporánea, del presente',         alto: 'evocativa, retro, mira hacia atrás' },
};

/** Campos categóricos: un valor de la lista. */
export const CATEGORICOS = {
  escenario: [
    'urbano', 'suburbano', 'rural', 'naturaleza_salvaje', 'interior_cerrado',
    'mar', 'desierto', 'nieve', 'espacio', 'carretera',
  ],
  clima_visual: ['calido', 'frio', 'lluvioso', 'arido', 'neutro'],
  epoca: ['pasado_remoto', 'siglo_xx', 'presente', 'futuro_cercano', 'futuro_lejano', 'atemporal'],
  musica: ['orquestal', 'electronica', 'rock_pop', 'jazz_blues', 'folk_tradicional', 'hiphop', 'casi_sin_musica'],
  protagonista: ['solitario', 'duo', 'grupo', 'familia', 'antiheroe', 'ensamble_coral'],
  // Describe con qué sensación te levantás del sillón. NO spoilea la trama.
  sabor_final: ['luminoso', 'agridulce', 'amargo', 'ambiguo', 'catartico'],
  paleta: ['saturada', 'desaturada', 'blanco_y_negro', 'contrastada', 'pastel'],
};

/**
 * Servicios cubiertos por el MVP.
 * `tmdb_id` son los provider IDs de TMDb para región AR.
 * Verificados el 2/8/2026 con `npm run check` contra /watch/providers/movie?watch_region=AR.
 *
 * Star+ NO figura: se fusionó con Disney+ en Latinoamérica y su catálogo
 * (Fox, ESPN, contenido adulto de Star) ya viene bajo "Disney Plus" (337).
 */
export const SERVICIOS = {
  netflix: { nombre: 'Netflix',     tmdb_id: 8,    nombre_tmdb: 'Netflix' },
  disney:  { nombre: 'Disney+',     tmdb_id: 337,  nombre_tmdb: 'Disney Plus' },
  max:     { nombre: 'Max',         tmdb_id: 1899, nombre_tmdb: 'HBO Max' },
  prime:   { nombre: 'Prime Video', tmdb_id: 119,  nombre_tmdb: 'Amazon Prime Video' },
  mubi:    { nombre: 'MUBI',        tmdb_id: 11,   nombre_tmdb: 'MUBI' },
  // 350 es "Apple TV", el de suscripción (el ex Apple TV+). NO confundir con
  // "Apple TV Store" (id 2), que es alquiler y compra — igual quedaría afuera
  // porque solo tomamos `flatrate`, pero conviene tenerlo claro.
  apple:   { nombre: 'Apple TV+',   tmdb_id: 350,  nombre_tmdb: 'Apple TV' },
};

/** Solo nos interesa lo incluido en la suscripción, no alquiler ni compra. */
export const TIPO_DISPONIBILIDAD = 'flatrate';

/** Metadata que viene de TMDb, no de la IA. */
export const CAMPOS_METADATA = [
  'tmdb_id', 'titulo', 'titulo_original', 'anio', 'paises', 'idioma',
  'duracion', 'generos', 'director', 'sinopsis', 'poster', 'rating', 'votos', 'providers',
];

export const NOMBRES_EJES = Object.keys(EJES);
export const NOMBRES_CATEGORICOS = Object.keys(CATEGORICOS);
export const TODAS_LAS_DIMENSIONES = [...NOMBRES_EJES, ...NOMBRES_CATEGORICOS];

/**
 * JSON Schema para structured outputs de la API de Claude.
 * Garantiza que el etiquetado valide sin parseo defensivo.
 */
export function esquemaJsonPelicula() {
  const properties = {
    tmdb_id: { type: 'integer' },
  };

  for (const eje of NOMBRES_EJES) {
    properties[eje] = {
      type: 'integer',
      description: `0 = ${EJES[eje].bajo}; 100 = ${EJES[eje].alto}`,
    };
  }
  for (const campo of NOMBRES_CATEGORICOS) {
    properties[campo] = { type: 'string', enum: CATEGORICOS[campo] };
  }

  return {
    type: 'object',
    properties,
    required: ['tmdb_id', ...TODAS_LAS_DIMENSIONES],
    additionalProperties: false,
  };
}

/** El schema del lote completo que devuelve una llamada de etiquetado. */
export function esquemaJsonLote() {
  return {
    type: 'object',
    properties: {
      peliculas: { type: 'array', items: esquemaJsonPelicula() },
    },
    required: ['peliculas'],
    additionalProperties: false,
  };
}

/** Valida un objeto de atributos. Devuelve array de errores (vacío = ok). */
export function validarAtributos(attrs) {
  const errores = [];
  for (const eje of NOMBRES_EJES) {
    const v = attrs[eje];
    if (!Number.isInteger(v) || v < 0 || v > 100) {
      errores.push(`${eje}: se esperaba entero 0-100, llegó ${JSON.stringify(v)}`);
    }
  }
  for (const campo of NOMBRES_CATEGORICOS) {
    if (!CATEGORICOS[campo].includes(attrs[campo])) {
      errores.push(`${campo}: valor inválido ${JSON.stringify(attrs[campo])}`);
    }
  }
  return errores;
}

// Ejecutado directo: imprime el esquema para verificación rápida.
// (pathToFileURL, no template string: en Windows los paths con backslash y letra
//  de unidad no coinciden con file://... armado a mano)
const { pathToFileURL } = await import('node:url');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('\n=== ESQUEMA DE ATRIBUTOS ===\n');
  console.log(`Ejes continuos (0-100): ${NOMBRES_EJES.length}`);
  for (const [nombre, { bajo, alto }] of Object.entries(EJES)) {
    console.log(`  ${nombre.padEnd(16)} 0=${bajo}  ·  100=${alto}`);
  }
  console.log(`\nCategóricos: ${NOMBRES_CATEGORICOS.length}`);
  for (const [nombre, valores] of Object.entries(CATEGORICOS)) {
    console.log(`  ${nombre.padEnd(16)} ${valores.join(', ')}`);
  }
  console.log(`\nServicios: ${Object.values(SERVICIOS).map((s) => s.nombre).join(', ')}`);
  console.log(`\nTotal de dimensiones por película: ${TODAS_LAS_DIMENSIONES.length}`);
  console.log(`Metadata de TMDb: ${CAMPOS_METADATA.length} campos\n`);
}
