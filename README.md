# ¿Qué veo?

Tres preguntas raras y una película para ver esta noche — de las que **ya podés ver** con lo que pagás.

Resuelve dos problemas del streaming: no saber dónde está cada película, y no saber qué ver (el zapping que ya no existe).

**→ [felipevenancio93.github.io/selector-peliculas](https://felipevenancio93.github.io/selector-peliculas/)**

---

## Cómo funciona

1. Decís qué servicios pagás. El catálogo se recorta a lo que podés ver ahora mismo.
2. La app toma 30 películas al azar y te hace **3 preguntas oblicuas**: sobre el clima, la hora del día, cuánta batería mental te queda, cómo querés estar cuando se prenda la luz del living.
3. Te devuelve **3 películas** con una línea de por qué cada una.

Las preguntas se hacen **a ciegas**: sin posters, sin títulos. Si ves las películas, elegís por película en vez de por ánimo.

## La decisión de diseño que ordena todo

**Cero llamadas a IA en runtime.**

Cada película está etiquetada con 19 dimensiones que describen *cómo se siente verla* — ritmo, luz, densidad de diálogo, clima visual, escenario, escala, sabor final. Ese etiquetado lo hace Claude **una sola vez, en build-time**, y queda congelado en un JSON de 610 KB.

En el navegador no hay ningún modelo: cada respuesta es scoring numérico determinístico. Resultado: **funciona sin internet, cuesta cero por uso, y responde en 10 ms**.

## El motor

Lo que evita que sea un formulario: la app **no elige la pregunta al azar**. Para cada pregunta candidata simula cómo partiría las 30 películas del pool y calcula la entropía. Elige la que reparte más parejo.

Así nunca te pregunta algo que no descarte nada. En 1.500 rondas simuladas, la entropía media fue **0,938** sobre 1.

| Métrica (500 sesiones simuladas) | |
|---|---|
| Sesiones que terminan con 3 películas | 500/500 |
| Cobertura del catálogo | 82% (657 de 800) |
| Película más repetida | 0,6% de los resultados |
| Tiempo por sesión | 9,7 ms |

## Los números

| | |
|---|---|
| Películas | 800, curadas de 2.460 candidatas |
| Servicios | Netflix, Disney+, Max, Prime Video, MUBI (Argentina) |
| Dimensiones por película | 19 |
| Preguntas | 35 |
| Peso del catálogo | 610 KB |
| Costo del etiquetado | USD 1,86 — una sola vez |

## Correrlo local

```bash
npm install
cp .env.example .env      # completá TMDB_API_KEY y ANTHROPIC_API_KEY
npm run check             # verifica credenciales y provider IDs
npm run refresh           # pipeline completo (~25 min, ~USD 2)
npx serve app -l 5173
```

### El pipeline por partes

| Comando | Qué hace | Cuesta |
|---|---|---|
| `npm run check` | Verifica credenciales y resuelve provider IDs de TMDb | — |
| `npm run fetch` | Descubre y baja el catálogo disponible en AR | — |
| `npm run curate` | Curaduría a 800 con diversidad y piso de calidad | — |
| `npm run enrich` | Etiqueta con Claude las 19 dimensiones | ~USD 2 |
| `npm run build` | Ensambla `app/movies.json` | — |
| `npm run test:engine` | 500 sesiones simuladas + métricas | — |
| `npm run validate:questions` | Valida el banco contra el esquema | — |

`enrich` es incremental: no vuelve a etiquetar lo que ya está en `data/enriched.json`. Probá primero con `node scripts/3_enrich_ai.js --muestra=30`.

## Mantenimiento

Los catálogos de streaming rotan. Conviene refrescar **cada 2-3 meses**:

```bash
npm run check     # los provider IDs cambian cuando las marcas se fusionan
rm -rf data/raw/cache
npm run refresh
```

Después **subí `VERSION` en `app/sw.js`** — si no, el service worker sirve el catálogo viejo para siempre.

## Estructura

```
scripts/     build-time: TMDb, curaduría, etiquetado con IA
data/        catálogo en sus distintas etapas
questions/   banco de preguntas con perfiles vectoriales
app/         lo que se despliega — HTML/CSS/JS vanilla, sin frameworks
docs/PLAN.md estado por etapas
CLAUDE.md    decisiones, esquema y reglas del proyecto
```

`app/js/engine.js` es un módulo puro: sin DOM, sin fetch, sin localStorage. Se testea desde Node.

## Privacidad

No hay servidor, no hay cuentas, no hay analytics. Los servicios que configurás y tu historial quedan en el `localStorage` de tu dispositivo. Lo único que sale a la red son los posters de TMDb.

---

Datos de películas y disponibilidad: [TMDb](https://www.themoviedb.org/) (disponibilidad vía JustWatch). Este producto usa la API de TMDb pero no está avalado ni certificado por TMDb.
