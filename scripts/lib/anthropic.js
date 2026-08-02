/**
 * Cliente de Claude para el etiquetado. SOLO build-time.
 *
 * La rúbrica es larga y se repite en cada request, así que va cacheada
 * (prompt caching): a partir del segundo lote, esos tokens cuestan ~10%.
 *
 * Structured outputs garantiza que la respuesta valide contra el esquema —
 * sin parseo defensivo ni reintentos por JSON roto.
 */
import Anthropic from '@anthropic-ai/sdk';
import 'dotenv/config';
import { EJES, CATEGORICOS, NOMBRES_EJES, NOMBRES_CATEGORICOS, esquemaJsonLote } from './schema.js';

export const MODELO = 'claude-sonnet-5';

const cliente = new Anthropic();

/** Construye la rúbrica que el modelo usa para etiquetar. Estable entre lotes. */
export function construirRubrica() {
  const ejes = NOMBRES_EJES.map(
    (e) => `- **${e}** (0-100): 0 = ${EJES[e].bajo}. 100 = ${EJES[e].alto}.`
  ).join('\n');

  const cats = NOMBRES_CATEGORICOS.map(
    (c) => `- **${c}**: uno de ${CATEGORICOS[c].map((v) => `\`${v}\``).join(', ')}`
  ).join('\n');

  return `Sos un crítico de cine que etiqueta películas para un motor de recomendación.

Para cada película te doy título, año, director, duración, géneros, país y sinopsis.
Tenés que devolver un perfil de atributos que describa **cómo se siente verla**, no
de qué trata. Usá lo que sepas de la película más allá de la sinopsis.

## Ejes continuos (enteros de 0 a 100)

${ejes}

## Campos categóricos (exactamente uno de los valores listados)

${cats}

## Cómo calibrar

- **Usá todo el rango.** Si todo te queda entre 40 y 60, las preguntas del motor
  no van a poder distinguir nada. Una comedia liviana tiene \`peso_emocional\`
  cerca de 15, no de 45. Una película de terror tiene \`tension\` cerca de 90.
- **Los ejes son independientes.** Una película puede ser luminosa y devastadora
  a la vez (\`luz\` 80, \`peso_emocional\` 85). No los correlaciones por reflejo.
- **\`exigencia\` no es "prestigio".** Mide cuánta atención necesita, no cuán
  buena es. Un thriller de acción bien hecho puede tener \`exigencia\` 20.
- **\`escenario\` es dónde transcurre la mayor parte**, no dónde empieza.
- **\`sabor_final\` es la sensación con la que te levantás del sillón**, no lo que
  pasa en la trama. No spoilea nada: describe el estado de ánimo resultante.
  \`catartico\` = se sufre pero libera. \`amargo\` = te deja mal. \`ambiguo\` = te
  deja sin saber qué sentir.
- **\`epoca\` es cuándo transcurre la historia**, no cuándo se filmó. Una película
  de 1975 ambientada en 1920 es \`siglo_xx\`. \`atemporal\` solo si de verdad no
  hay marca temporal (fábulas, algunas animaciones).
- **\`musica\` es lo que predomina**, incluyendo la banda sonora original.
  \`casi_sin_musica\` es una elección estética fuerte, no "no me acuerdo".
- Si no conocés la película, inferí del género, país, época y sinopsis. Es
  preferible una estimación razonable que un valor de compromiso en el medio.

Devolvé un objeto por película, con su \`tmdb_id\` exacto.`;
}

/** Formatea una película para el prompt: compacto pero suficiente. */
export function formatearPelicula(p) {
  const partes = [
    `tmdb_id: ${p.tmdb_id}`,
    `Título: ${p.titulo}${p.titulo_original && p.titulo_original !== p.titulo ? ` (orig.: ${p.titulo_original})` : ''}`,
    `Año: ${p.anio}`,
    p.director ? `Director: ${p.director}` : null,
    `Duración: ${p.duracion} min`,
    p.generos?.length ? `Géneros: ${p.generos.join(', ')}` : null,
    p.paises?.length ? `País: ${p.paises.join(', ')}` : null,
    `Idioma original: ${p.idioma}`,
    `Sinopsis: ${p.sinopsis}`,
  ];
  return partes.filter(Boolean).join('\n');
}

/**
 * Etiqueta un lote de películas.
 * @returns {Promise<{peliculas: object[], uso: object}>}
 */
export async function etiquetarLote(peliculas, rubrica) {
  const contenido = peliculas.map(formatearPelicula).join('\n\n---\n\n');

  const respuesta = await cliente.messages.create({
    model: MODELO,
    max_tokens: 16000,
    // La rúbrica es idéntica en todos los lotes → se cachea y baja el costo ~90%
    // sobre esa porción a partir del segundo request.
    system: [{ type: 'text', text: rubrica, cache_control: { type: 'ephemeral' } }],
    output_config: { format: { type: 'json_schema', schema: esquemaJsonLote() } },
    messages: [
      {
        role: 'user',
        content: `Etiquetá estas ${peliculas.length} películas:\n\n${contenido}`,
      },
    ],
  });

  const texto = respuesta.content.find((b) => b.type === 'text')?.text ?? '{}';
  const { peliculas: etiquetadas } = JSON.parse(texto);

  return { peliculas: etiquetadas ?? [], uso: respuesta.usage };
}

/** Precios USD por millón de tokens para claude-sonnet-5 (verificado 2/8/2026). */
export const PRECIOS = {
  entrada: 2.0,        // precio introductorio, vigente hasta 31/8/2026
  salida: 10.0,
  cache_escritura: 2.5, // 1.25x entrada
  cache_lectura: 0.2,   // 0.1x entrada
};

export function calcularCosto(uso) {
  const m = 1_000_000;
  return (
    ((uso.input_tokens ?? 0) * PRECIOS.entrada +
      (uso.output_tokens ?? 0) * PRECIOS.salida +
      (uso.cache_creation_input_tokens ?? 0) * PRECIOS.cache_escritura +
      (uso.cache_read_input_tokens ?? 0) * PRECIOS.cache_lectura) /
    m
  );
}
