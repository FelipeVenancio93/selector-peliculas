# CLAUDE.md — Selector de Películas

## Qué es esto

Una app web (PWA) que resuelve dos problemas del streaming moderno:

1. **"¿Dónde está esta película?"** — el usuario configura qué servicios paga y la app filtra el catálogo a lo que realmente puede ver.
2. **"No sé qué ver"** (el problema principal) — un asistente que reemplaza el zapping: toma una muestra aleatoria del catálogo disponible, hace **3 preguntas creativas y aparentemente abstractas**, y devuelve **3 películas** para elegir.

El MVP trabaja sobre el problema 2.

## Principio de arquitectura (el más importante)

**Toda la IA ocurre en build-time. El runtime es JavaScript determinístico.**

- Un script de Node etiqueta cada película con ~19 dimensiones usando la API de Claude. Se corre **una vez** (y después solo para películas nuevas).
- El resultado queda congelado en `data/movies.json`.
- La app en el navegador solo hace scoring numérico sobre ese JSON. Cero API calls, cero tokens, funciona offline.

Si alguna vez aparece la tentación de llamar a un LLM desde el navegador: **no**. Rompe el requisito central.

## Decisiones tomadas (2 agosto 2026)

| # | Decisión | Elegido |
|---|---|---|
| 1 | Plataforma | Web estática + PWA (GitHub Pages, instalable, offline) |
| 2 | Catálogo | TMDb API en build-time, con `watch/providers` región AR |
| 3 | Atributos abstractos | IA en build-time, una sola vez, congelados en JSON |
| 4 | Servicios | Netflix, Disney+, Max, Prime Video, MUBI |
| 5 | Tamaño base | ~800 películas curadas |
| 6 | Motor de preguntas | Banco fijo (~60) + selección inteligente por entropía |
| 7 | Memoria | Historial local (localStorage): ya la vi / no me interesa / la elegí |
| 8 | Contenido | Solo películas (series quedan fuera del MVP) |
| 9 | Criterio de selección | **Calificación, no popularidad** |

### Sobre la decisión 9

Felipe fue explícito: no le interesa qué mira mucha gente, le interesa qué le pareció bueno a la gente. Eso se implementa en dos lugares:

- `1_fetch_tmdb.js` ordena **siempre** por `vote_average.desc`, nunca por `popularity.desc`. La variedad sale de barrer tres umbrales de `vote_count` (500 / 120 / 25), no de mezclar criterios. El umbral bajo es el que deja entrar MUBI, cine clásico y no-anglo, que nunca junta votos suficientes para los umbrales de una plataforma masiva.
- `2_curate.js` usa un puntaje bayesiano con `PESO_PRIOR = 150`. Ese número **es el dial calidad-vs-popularidad**: alto empuja hacia lo masivo, bajo deja entrar ruido (9,5 con 30 votos). Si en algún momento el catálogo se siente demasiado mainstream, bajarlo; si aparecen rarezas con rating inflado, subirlo.

## Estructura

```
Claude Selector Peliculas/
├── CLAUDE.md                    # este archivo
├── docs/PLAN.md                 # plan por etapas, estado de avance
├── package.json
├── .env                         # TMDB_API_KEY, ANTHROPIC_API_KEY (gitignored)
│
├── scripts/                     # BUILD-TIME — nunca se envía al navegador
│   ├── 1_fetch_tmdb.js          # baja catálogo + providers AR → data/raw/
│   ├── 2_curate.js              # filtra/rankea a ~800 → data/curated.json
│   ├── 3_enrich_ai.js           # etiqueta con Claude → data/enriched.json
│   ├── 4_build_dataset.js       # arma data/movies.json final (comprimido)
│   └── lib/
│       ├── tmdb.js              # cliente TMDb + rate limiting
│       ├── schema.js            # esquema de atributos (fuente única de verdad)
│       └── anthropic.js         # cliente Claude + batching
│
├── data/
│   ├── raw/                     # crudo de TMDb (gitignored)
│   ├── overrides.json           # curaduría manual de Felipe (incluir/excluir)
│   ├── curated.json             # salida etapa 1-2
│   ├── enriched.json            # salida etapa 3
│   └── movies.json              # ← lo que consume la app
│
├── questions/
│   └── bank.json                # banco de ~60 preguntas con perfiles vectoriales
│
└── app/                         # RUNTIME — lo que se deploya
    ├── index.html
    ├── manifest.json            # PWA
    ├── sw.js                    # service worker (cachea movies.json)
    ├── css/
    └── js/
        ├── engine.js            # motor: muestreo, selección de pregunta, scoring
        ├── questions.js         # carga y evalúa el banco
        ├── storage.js           # servicios configurados + historial (localStorage)
        └── ui.js                # pantallas y transiciones
```

## Esquema de atributos

Definido en `scripts/lib/schema.js`. **Es la fuente única de verdad**: el script de IA, el banco de preguntas y el motor leen de ahí. Si cambia una dimensión, cambia en un solo lugar.

### Ejes continuos (0-100)

| Eje | 0 | 100 |
|---|---|---|
| `ritmo` | contemplativo, lento | frenético |
| `luz` | oscura, nocturna | luminosa, soleada |
| `dialogo` | silenciosa, visual | verborrágica |
| `peso_emocional` | liviana | demoledora |
| `exigencia` | se ve en piloto automático | exige atención total |
| `humor` | nada | comedia pura |
| `tension` | relajada | angustiante |
| `fantasia` | realista | fantástica, estilizada |
| `escala` | íntima, pocos personajes | épica |
| `romance` | ausente | central |
| `violencia` | ausente | extrema |
| `nostalgia` | contemporánea | evocativa, retro |

### Categóricos

| Campo | Valores |
|---|---|
| `escenario` | urbano, suburbano, rural, naturaleza_salvaje, interior_cerrado, mar, desierto, nieve, espacio, carretera |
| `clima_visual` | calido, frio, lluvioso, arido, neutro |
| `epoca` | pasado_remoto, siglo_xx, presente, futuro_cercano, futuro_lejano, atemporal |
| `musica` | orquestal, electronica, rock_pop, jazz_blues, folk_tradicional, hiphop, casi_sin_musica |
| `protagonista` | solitario, duo, grupo, familia, antiheroe, ensamble_coral |
| `sabor_final` | luminoso, agridulce, amargo, ambiguo, catartico |
| `paleta` | saturada, desaturada, blanco_y_negro, contrastada, pastel |

**`sabor_final` no spoilea**: describe la sensación con la que te levantás del sillón, no lo que pasa.

### Metadata dura (viene de TMDb, no de IA)

`tmdb_id`, `titulo`, `titulo_original`, `anio`, `paises[]`, `idioma`, `duracion`, `generos[]`, `director`, `sinopsis`, `poster`, `rating`, `votos`, `providers[]`

## Las dos estrategias

Conviven porque sirven a momentos distintos. Ninguna es "la correcta".

| | **Zapping** (default) | **A fondo** |
|---|---|---|
| Punto de partida | 30 al azar | Todo el catálogo disponible |
| Preguntas | 3 | 5 |
| Mecánica | poda 30 → 12 → 6 → 3 | acumula puntaje, nadie se elimina |
| Resultado | las mejores de las 30 sorteadas | **la mejor coincidencia real** |

Medido sobre 600 sesiones (`node scripts/comparar_estrategias.js`):

| | Zapping | A fondo |
|---|---|---|
| Afinidad de la ganadora | 77,9 | **84,3** |
| Cuánto le faltó a la mejor posible | 11,3 | **0,0** |
| Cobertura del catálogo | **86,5%** | 47,8% |
| Las 20 más frecuentes acaparan | **8,2%** | 24,3% |

**A fondo es objetivamente mejor en lo que promete** — devuelve *la* mejor coincidencia, no la mejor de 30 sorteadas. **Zapping es mejor en variedad**: con respuestas parecidas, A fondo repite.

Detalles de implementación de A fondo:
- Nadie se elimina. Una película que falla una pregunta puede recuperarse acertando las otras cuatro.
- Las preguntas se eligen midiendo entropía sobre las **mejores 120 acumuladas**, no sobre las 800. Sin eso la pregunta 2 se elegiría contra el mismo pool que la 1 y dejaría de adaptarse.
- Los empates en el puesto 3 se sortean.
- **5 preguntas es el punto elegido**: con 4 la cobertura cae a 37%, con 7 se nota la demora sin ganar afinidad.

## Cómo funciona el motor (runtime)

1. **Filtro de servicios** → subset del catálogo (`providers` ∩ servicios del usuario).
2. **Filtros opcionales** pre-ruleta: década, país/región, género, duración máxima.
3. **Muestreo**: 30 películas al azar, penalizando las mostradas recientemente (historial).
4. **Ronda 1** → elegir pregunta → responder → podar a ~12.
5. **Ronda 2** → 12 → 6.
6. **Ronda 3** → 6 → 3 finalistas.
7. Mostrar 3 tarjetas con poster, título, año, director, **una línea de "por qué esta"** (template, no IA) y dónde verla.

### Selección de pregunta

No se elige al azar. Para cada pregunta candidata del banco, se simula la partición del pool actual y se calcula la **entropía**: se elige la pregunta que reparte las películas de forma más pareja entre sus opciones. Una pregunta donde 28 de 30 caen en la misma opción no descarta nada y no se hace.

Restricciones: no repetir pregunta en la misma sesión, no repetir el mismo eje dominante dos rondas seguidas.

### Scoring

**Soft, nunca filtro duro.** Cada opción define un perfil objetivo (parcial) sobre los ejes:

- **Eje continuo**: `score = 100 - |peli[eje] - objetivo|`
- **Categórico**: match exacto = 100, match en lista secundaria = 50, sin match = 0

Score total = promedio ponderado según los pesos del perfil. Se conserva el top-N, se descarta el resto. Nunca se filtra a cero candidatas.

## Convenciones de código

- **Node ESM** (`"type": "module"`), Node 25 ya instalado.
- **Sin frameworks en la app**: HTML/CSS/JS vanilla. El motor tiene que ser legible y testeable en Node sin DOM.
- `engine.js` es **puro**: recibe `(pool, respuestas)`, devuelve resultados. Sin `document`, sin `fetch`. Así se testea desde Node.
- Todo el texto de la app en **español rioplatense** ("vos", no "tú").
- Los IDs internos (ejes, valores categóricos) en **snake_case sin tildes**.

## APIs y credenciales

- **TMDb**: gratis con cuenta. Token v4 (Bearer) en `.env` como `TMDB_API_KEY`. Endpoints usados: `/discover/movie`, `/movie/{id}`, `/movie/{id}/watch/providers`, `/movie/{id}/credits`.
  - Región para providers: `AR`. **Solo se usa `flatrate`** (incluido en suscripción) — se descarta `rent`, `buy` y `ads`. Eso resuelve el problema de Prime Video, que mezcla incluido con alquiler.
  - **Provider IDs verificados el 2/8/2026** con `npm run check`: Netflix 8, Disney Plus 337, HBO Max 1899, Amazon Prime Video 119, MUBI 11.
  - **Star+ no existe más como proveedor** en TMDb: se fusionó con Disney+ en Latinoamérica y su catálogo ya cae bajo Disney Plus (337).
  - Correr `npm run check` antes de cada `npm run refresh`: los IDs cambian cuando las marcas se fusionan o rebrandean.
- **Anthropic**: `ANTHROPIC_API_KEY` en `.env`. Solo se usa en `3_enrich_ai.js`.
  - Modelo: `claude-sonnet-5` (buen juicio sobre tono/ritmo/atmósfera a costo bajo).
  - Se usa **Batch API** (50% de descuento) + **structured outputs** (`output_config.format` con json_schema) para garantizar que el JSON valide.
  - Lotes de ~20 películas por request. ~40 requests para 800 películas.
  - **Costo estimado: USD 1-2, una sola vez.** Con Opus 5 serían ~USD 2,50; con Haiku 4.5 ~USD 0,50.
  - Prompt caching en el system prompt (la rúbrica de atributos es larga y se repite en cada request).

## Los dos modos de pregunta

Cada pregunta tiene **dos redacciones**: `texto` (críptica, el default) y `texto_literal` (directa), y cada opción tiene `label` y `label_literal`. El usuario elige con un interruptor en el inicio.

**Regla inviolable: las dos redacciones comparten el mismo perfil** (`ejes`, `cats`, `pesos`). Solo cambia el texto. Por eso el motor no se entera del modo — lee el perfil y nunca el texto — y los resultados son idénticos en ambos. Si alguna vez hace falta que una versión apunte a otra cosa, **no es una redacción alternativa: es otra pregunta**, y va como entrada nueva del banco.

Al escribir la versión literal, cuidado cuando el perfil mueve varios ejes: nombrar solo el dominante está bien, pero si la promesa queda muy por debajo de lo que la opción hace, conviene partir la pregunta en dos.

### La regla de las crípticas: vuelo sí, enigma no

Una pregunta críptica **tiene que poder contestarse en un segundo**. Si el usuario necesita descifrar la metáfora antes de saber qué quiere, la pregunta falló, por linda que suene.

La prueba práctica: *¿esto se contesta mirándose a uno mismo, o hay que traducirlo primero?*

| Falla | Funciona |
|---|---|
| *¿Qué se respira en el aire?* → "Aire acondicionado y café frío" | *Si pudieras estar en otro lugar ahora mismo, ¿dónde?* → "Adentro, con la puerta cerrada" |
| *Si la película te tocara la piel, ¿qué temperatura tendría?* | *¿Querés entrar en calor o enfriarte?* |
| *¿La película mira para arriba o para abajo?* | *¿Querés aire o querés encierro?* |
| *Si tuvieras que colgar un fotograma en la pared, ¿de qué color sería?* | *¿De qué color tenés ganas hoy?* |

Las que mejor funcionan preguntan por **tu estado**, no por atributos del film: *¿Cuánta batería mental te queda?*, *¿Vas a mirar el celular?*, *¿Hay celulares en esta película?*. Sabés al instante si venís cansado; no sabés si querés "escala épica".

La diferencia entre los dos modos es **con vuelo vs. al hueso**, nunca *entendible vs. no entendible*.

## Modo dos personas

Con `personas: 2`, la misma pregunta la contestan las dos antes de podar, y el puntaje **no es el promedio**: es `0,7 × peor + 0,3 × promedio`. Promediar produce el compromiso que no le gusta a nadie — pesa más evitar que alguien la pase mal que maximizar la suma.

El motor ya soporta N personas (`puntuarConjunto` recibe un array); el límite de 2 está solo en la interfaz.

## Reglas de la interfaz

- **Las preguntas van a ciegas.** Nada de posters, títulos ni sinopsis mientras se responde. Si el usuario ve las películas, elige por película en vez de por ánimo y el mecanismo entero pierde sentido. Lo único que se muestra es el contador de candidatas.
- **Ninguna opción puede quedar sin perfil.** Una opción con `ejes: {}` y sin `cats` baja la entropía de toda la pregunta y hace que el motor **nunca la elija**. Ya pasó con `subtitulos` y `vieja_o_nueva`. Si querés un "me da igual", sabé que le estás costando visibilidad a esa pregunta.
- **`engine.js` no toca el DOM.** Ni `document`, ni `fetch`, ni `localStorage`. Todo eso vive en `ui.js` y `storage.js`. Así el motor se testea desde Node.
- **Al regenerar `movies.json`, subir `VERSION` en `app/sw.js`.** El service worker cachea el catálogo; sin bump, el usuario se queda con el viejo para siempre.
- **`npm run build` copia `bank.json` a `app/`.** Lo que se despliega tiene que ser autocontenido: la app nunca lee de `questions/` ni de `data/`.

## Reglas de trabajo

- **Nunca llamar a un LLM desde `app/`.** Si hace falta algo nuevo del modelo, se agrega al pipeline de build.
- **No editar `data/movies.json` a mano.** Se regenera con los scripts. La curaduría manual va en `data/overrides.json`.
- **Los scripts son idempotentes y cacheados**: `1_fetch_tmdb.js` no vuelve a bajar lo que ya está en `data/raw/`; `3_enrich_ai.js` no vuelve a etiquetar lo que ya está en `data/enriched.json`. Reetiquetar todo cuesta plata.
- **La clave de cache de TMDb se hashea, nunca se trunca.** Ya nos mordió una vez: las URLs de `/discover` son largas y los parámetros que las distinguen (`vote_count.gte`, `sort_by`, `page`) van al final, así que truncar hacía que 70 combinaciones × 11 páginas colapsaran al mismo archivo y el script devolviera siempre lo mismo sin avisar. Si tocás `claveCache()` en `lib/tmdb.js`, mantené el hash del querystring completo.
- **Cuando cambien los criterios de descubrimiento, borrar `data/raw/cache/`.** Si no, seguís leyendo respuestas viejas y creés que el cambio no tuvo efecto.
- Cada etapa del plan se cierra con algo **corrible y verificable**, no con código a medias.
- Al terminar una etapa, actualizar el estado en `docs/PLAN.md`.
