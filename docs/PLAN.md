# Plan por etapas — MVP Selector de Películas

Estado: ⬜ pendiente · 🟡 en curso · ✅ hecho

Cada etapa cierra con **algo corrible y verificable**. No se avanza a la siguiente sin eso.

---

## Etapa 0 — Andamiaje ✅

**Objetivo:** que el proyecto exista y arranque.

- [x] `CLAUDE.md` con decisiones, esquema y reglas
- [x] Estructura de carpetas
- [x] `docs/PLAN.md` (este archivo)
- [x] `package.json` + dependencias instaladas (`dotenv`, `p-limit`, `@anthropic-ai/sdk`)
- [x] `.env.example` + `.gitignore`
- [x] `scripts/lib/schema.js` — esquema de atributos como fuente única de verdad

- [x] `.env` con el token de TMDb
- [x] `scripts/lib/tmdb.js` — cliente con auth v4, rate limiting, reintentos y cache en disco
- [x] `scripts/0_check_setup.js` — verifica credenciales y resuelve provider IDs reales

**Verificable:** ✅ `npm run schema` imprime 12 ejes + 7 categóricos = 19 dimensiones.
**Verificable:** ✅ `npm run check` — credenciales OK, los 5 provider IDs confirmados contra TMDb/AR.

**Hallazgo:** Star+ ya no existe como proveedor en TMDb (fusionado con Disney+ en LatAm). Quedaron 5 servicios, no 6. Su catálogo sigue cubierto vía Disney Plus.

---

## Etapa 1 — Pipeline de datos: catálogo real ✅

**Objetivo:** saber qué películas están efectivamente disponibles en tus 5 servicios en Argentina.

- [x] `scripts/1_fetch_tmdb.js` — barrido servicio × década × 3 umbrales de votos, siempre por `vote_average.desc`
- [x] `scripts/2_curate.js` — puntaje bayesiano, servicio primario = el más escaso, round-robin por bucket, tope por director, piso de calidad
- [x] `data/overrides.json` para curaduría manual

**Verificable:** ✅ 2.460 candidatas → 2.056 con disponibilidad vigente → **800 curadas**.

Resultado: media de rating 7,57 · 28 idiomas · 572 directores · 7 décadas repartidas (74-134 c/u) · MUBI conserva 135 títulos pese a tener el catálogo más chico.

**Bug encontrado y corregido:** la clave de cache de TMDb se truncaba a 180 caracteres y las URLs de `/discover` son más largas, así que `vote_count.gte`, `sort_by` y `page` quedaban fuera de la clave. Las 70 combinaciones × 11 páginas colapsaban al mismo archivo. Se pasó a hash SHA1 del querystring completo. Antes del fix: 606 candidatas. Después: 2.460.

**Ajuste sobre el plan original:** se sacó `popularity.desc` del descubrimiento por pedido explícito de Felipe (importa la calificación, no cuánta gente la vio). La variedad ahora sale de tres umbrales de votos, no de mezclar criterios de orden.

**Riesgo conocido:** la cobertura de `watch/providers` de TMDb (datos de JustWatch) es buena pero no perfecta. Se mitiga con `overrides.json`.

---

## Etapa 2 — Etiquetado con IA ✅

**Objetivo:** que cada película tenga su vector de 19 dimensiones.

- [x] `scripts/lib/anthropic.js` — rúbrica, formateo, cálculo de costo
- [x] `scripts/3_enrich_ai.js` — lotes de 20, structured outputs, prompt caching, guardado incremental, `--muestra=N`
- [x] Muestra de 30 revisada a ojo antes de largar el resto
- [x] Las 800 etiquetadas
- [x] `scripts/4_build_dataset.js` — ensambla `movies.json`

**Verificable:** ✅ 800/800 etiquetadas, cero rechazos de schema, dataset de **610 KB** (781 bytes por película).

**Costo real: USD 1,86** con `claude-sonnet-5`, en 5,2 minutos. El prompt caching leyó 135.837 tokens a precio de cache (10% del normal) — sin eso habrían sido ~USD 2,10.

Nota: se usó la API común con concurrencia 4, no la Batch API. La Batch habría costado la mitad pero con latencia de hasta 1 hora; a este volumen no valía la pena esperar. Si algún día el catálogo crece a varios miles, conviene cambiar.

**Calidad del etiquetado:** los ejes usan todo el rango (p10-p90 típico de 20-80). Prueba de que entendió la tarea: la trilogía de *El señor de los anillos* escala `escala` 85→90→95 y muta `sabor_final` de `agridulce`→`ambiguo`→`catartico`.

---

## Etapa 3 — Banco de preguntas 🟡 (adelantada, falta ampliar)

**Objetivo:** ~60 preguntas creativas que no parezcan un formulario.

- [ ] `questions/bank.json` con estructura: `{id, texto, opciones: [{label, perfil, peso}]}`
- [ ] Cubrir todas las familias temáticas:
  - **clima y luz** ("¿qué entra por la ventana?")
  - **geografía** ("¿adónde querés que te lleve?")
  - **ánimo del espectador** ("¿cómo llegaste hoy?")
  - **momento del día**
  - **velocidad del habla** ("¿te bancás que hablen rápido?")
  - **música**
  - **tipo de protagonista** ("¿con quién querés pasar dos horas?")
  - **densidad mental** ("¿cuánta batería te queda?")
  - **cómo querés terminar** (sabor final, sin spoilers)
  - **escala** (íntima vs. épica)
  - **paleta visual**
  - **tramas veladas** (referencias oblicuas a estructuras narrativas)
- [x] `scripts/validate_questions.js` — chequea ejes, categóricos, enums, pesos huérfanos y cobertura

**Estado:** 35 preguntas, 120 opciones, las 19 dimensiones cubiertas, validador limpio.

**Falta:** llegar a ~60. Las familias flacas son `paleta`, `romance`, `violencia`, `nostalgia` (1 pregunta c/u) y `epoca` (5 opciones apuntándole, la cobertura más baja).

**Verificable:** el validador pasa limpio y hay al menos 3 preguntas por familia.

---

## Etapa 4 — Motor ✅

**Objetivo:** el corazón. Testeable en Node, sin navegador.

- [x] `app/js/engine.js` — módulo puro: `muestrear`, `elegirPregunta` (entropía), `puntuarOpcion`, `podar`, `explicar`, `crearSesion`. RNG con semilla para tests reproducibles.
- [x] `scripts/test_engine.js` — 500 sesiones simuladas

**Verificable:** ✅ 500/500 sesiones terminan con 3 finalistas.

| Métrica | Resultado | Umbral |
|---|---|---|
| Sesiones completas | 500/500 | 500 |
| Cobertura del catálogo | 82,1% (657/800) | ≥30% |
| Película más repetida | 0,60% de los slots | ≤5% |
| Entropía media de las preguntas | 0,938 | ≥0,50 |
| Rondas con entropía < 0,3 | 0 | — |
| Tiempo por sesión | 9,7 ms | — |

La entropía de 0,938 confirma que la selección por partición funciona: casi nunca hace una pregunta que no descarte nada.

**Pendiente menor:** dos preguntas (`subtitulos`, `vieja_o_nueva`) nunca se eligen porque tienen una opción "me da igual" sin perfil, lo que les baja la entropía. Reescribirlas o aceptar que son relleno.

---

## Etapa 5 — Interfaz ✅

**Objetivo:** que se pueda usar.

- [x] Pantalla 1: configurar servicios (una vez, se guarda en localStorage)
- [x] Pantalla 2: inicio con filtros colapsados (década, género, duración) + contador en vivo
- [x] Pantalla 3: una pregunta por pantalla, **a ciegas** — sin posters ni títulos
- [x] Pantalla 4: las 3 finalistas con poster, "por qué esta", dónde verla y botones
- [x] Pantalla 5: historial
- [x] Diseño oscuro, serif para las preguntas, botones grandes

**Decisión de Felipe:** las preguntas van **a ciegas, sin posters**. Si ves las películas mientras respondés, elegís por película en vez de por ánimo y se rompe el mecanismo. Lo único que se muestra es el contador de candidatas (30 → 12 → 6), que da la sensación del embudo sin revelar nada.

**Verificable:** ✅ flujo completo probado en Chrome. 5 servicios → 3 preguntas → 3 finalistas, todo con el pulgar.

**Bug encontrado y corregido — explicaciones repetidas:** en el 42% de las sesiones dos tarjetas mostraban exactamente la misma frase ("Tiene música orquestal y pega fuerte" en las tres). Causa: `explicar()` solo usaba las dimensiones que tocaron las 3 respuestas — unas 6 en total — así que las coincidencias eran inevitables. Se arregló con dos cambios: (1) un `Set` compartido entre las tres tarjetas que penaliza fuerte las frases ya usadas, (2) una segunda fuente de frases sacada de los rasgos más extremos de cada película, aunque no se hayan preguntado. **42% → 0,5%**, y las explicaciones genéricas de 2,8% a 0,2%.

**Falsa alarma investigada:** parecía que los posters no cargaban (se veían como cajas oscuras en las capturas). Eran artefactos de compresión JPEG del screenshot; al hacer zoom se ven perfectos.

---

## Etapa 6 — Historial y PWA ✅

- [x] `app/js/storage.js` — servicios + historial (vistas / descartadas / elegidas / mostradas)
- [x] El muestreo excluye lo visto y lo descartado, y penaliza lo ya mostrado
- [x] `manifest.json` + `sw.js` + ícono SVG — instalable, precachea app y catálogo
- [x] Pantalla de historial con borrado individual y total

**Cómo funciona la memoria:** "ya la vi" y "no me interesa" son decisiones explícitas y excluyen la película para siempre. "Ya te la mostré" es solo fatiga: penaliza pero no excluye, y la lista se poda a las últimas 250 para que el muestreo no se quede sin material.

**Falta probar:** la instalación real en el celular y el modo avión. Los posters de TMDb no se precachean (son 800 imágenes); se cachean los que se van viendo y sin red simplemente no aparecen — la recomendación sigue funcionando.

⚠️ **Al regenerar `movies.json` hay que subir `VERSION` en `app/sw.js`.** Si no, el usuario se queda con el catálogo viejo cacheado para siempre.

---

## Etapa 7 — Deploy y mantenimiento ✅

- [x] Repo público: [github.com/FelipeVenancio93/selector-peliculas](https://github.com/FelipeVenancio93/selector-peliculas)
- [x] GitHub Actions publica **solo `app/`** — scripts y data cruda no van a internet
- [x] `npm run refresh` reejecuta el pipeline y solo etiqueta lo nuevo
- [x] README con instrucciones de mantenimiento

**Verificable:** ✅ **https://felipevenancio93.github.io/selector-peliculas/** — flujo completo probado contra producción: 5 servicios → 3 preguntas → 3 finalistas, service worker `activated`, cache `selector-app-v1` con los 9 archivos esenciales.

**Traspié del deploy:** el primer run del workflow falló porque el push ocurrió antes de habilitar Pages (`Get Pages site failed`). Se activó Pages con source = GitHub Actions y se relanzó: verde en 19 s. Si algún día se recrea el repo, habilitar Pages **antes** del primer push.

**Auditoría de secretos antes del push:** `.env` ignorado, `.env.example` con valores vacíos, cero coincidencias de `sk-ant-*` o del token de TMDb en el contenido commiteado. `data/enriched.json` sí se commitea a propósito: costó USD 1,86 producirlo y no tiene sentido volver a pagarlo.

### Rutina de refresco (cada 2-3 meses)

```bash
npm run check            # los provider IDs cambian cuando las marcas se fusionan
rm -rf data/raw/cache    # si no, seguís leyendo respuestas viejas
npm run refresh
# subir VERSION en app/sw.js  ← si no, el usuario se queda con el catálogo viejo
git add -A && git commit -m "refresco de catálogo" && git push
```

El push dispara el deploy solo.

---

---

## Etapa 8 — Modo literal, banco a 60 y modo dos personas ✅

Las tres cosas que Felipe pidió después del deploy, en su orden.

### 8a. Modo literal ✅

Interruptor en el inicio: **Preguntas raras** (default) / **Preguntas directas**. Las 60 preguntas y sus ~200 opciones tienen las dos redacciones (`texto_literal`, `label_literal`).

Las dos versiones comparten **exactamente el mismo perfil vectorial**. El motor lee `ejes`/`cats`/`pesos` y nunca `texto` ni `label`, así que el modo no puede afectarlo: verificado con 300 sesiones, resultados idénticos. El validador ahora exige ambas redacciones y avisa si alguien las deja iguales.

### 8b. Banco a 60 preguntas ✅

+25 preguntas priorizando las familias que tenían una sola (`paleta`, `romance`, `violencia`, `nostalgia` → 3 cada una) y abriendo `epoca` como familia propia.

**Bug de diseño corregido:** `subtitulos` y `vieja_o_nueva` nunca se elegían. Tenían una opción "me da igual" sin perfil, lo que bajaba su entropía por debajo de toda competidora — el motor las descartaba sistemáticamente. Ahora las tres opciones de cada una apuntan a algo.

| | Antes | Ahora |
|---|---|---|
| Preguntas | 35 | **60** |
| En uso | 33 | **59** |
| Entropía media | 0,938 | **0,967** |

Queda una sin usar: `tamano_mundo`, redundante con las nuevas de geografía. El motor prefiere las que parten mejor — está haciendo lo correcto.

### 8c. Modo dos personas ✅

Interruptor **Solo yo / Somos dos**. Con dos, cada pregunta la contestan ambos (se pasa el teléfono, indicador de turno en pantalla) y recién ahí se poda. Siguen siendo 3 preguntas, 6 taps.

**La decisión de diseño que importa: no se promedia.** Promediar produce el compromiso clásico que no le gusta a nadie — una película que a uno le encanta y al otro le repugna saca lo mismo que una tibia para los dos, y la tibia al menos no arruina la noche. El criterio es `0,7 × peor + 0,3 × promedio`: pesa el que peor la pasa, con el promedio como desempate.

Las finalistas que le cierran a los dos llevan un distintivo **✓ Les cerró a los dos**.

**Calibración del umbral de consenso:** la primera versión exigía que las 6 respuestas superaran el umbral y solo marcaba el 11% de las sesiones — inútil. Se pasó a promediar por persona y se barrió el umbral sobre 1.200 tarjetas simuladas con gustos *independientes* (el peor caso): 62 marcaba el 53% de las tarjetas (pierde sentido), 78 el 7% (inalcanzable). Quedó en **70 → 24%**.

Medido sobre 400 sesiones de gustos independientes: 400/400 terminan bien, el que peor la pasa saca **64,9/100** en promedio con la ganadora, y solo el 10% de las sesiones deja a alguien por debajo de 50.

---

## Fuera del MVP (para después)

### ~~Modo literal — dos versiones de cada pregunta~~ ✅ hecho en la Etapa 8a

Las preguntas actuales son deliberadamente oblicuas ("Hay una ventana en la película. ¿Qué se ve por ahí?"). Está bueno cuando querés jugar, pero a veces uno sabe lo que quiere y el rodeo molesta. Además hay gente a la que directamente le resulta críptico.

**La idea:** cada pregunta tiene **dos redacciones** y el usuario elige el modo. Un interruptor en el inicio: *Preguntas raras* / *Preguntas directas*.

| Críptica | Literal |
|---|---|
| Hay una ventana en la película. ¿Qué se ve por ahí? | ¿Preferís una película luminosa o una oscura? |
| ¿Cuánta batería mental te queda? | ¿Querés algo fácil de seguir o algo que exija atención? |
| Seamos honestos: ¿vas a mirar el celular? | ¿Cuánta concentración le vas a poder dedicar? |
| Algo se rompe en el minuto veinte. ¿Qué es? | ¿Qué tipo de conflicto te interesa: romántico, de acción, catástrofe o interno? |
| Cuando se prende la luz del living, ¿cómo querés estar? | ¿Querés un final feliz, triste o abierto? |

**Por qué es barato de implementar:** las dos versiones comparten **exactamente los mismos perfiles** (`ejes`, `cats`, `pesos`). Lo único que cambia es el texto de la pregunta y las etiquetas de las opciones. O sea:

- `bank.json` suma `texto_literal` a cada pregunta y `label_literal` a cada opción.
- El motor no se toca: sigue puntuando con los mismos vectores, la entropía es idéntica, los resultados son los mismos.
- `ui.js` elige qué campo renderizar según una preferencia guardada en localStorage.
- `validate_questions.js` chequea que ninguna pregunta quede sin su versión literal.

**Cuidado:** las dos redacciones tienen que apuntar al mismo perfil de verdad. Si la versión literal dice "¿luminosa u oscura?" pero el perfil también mueve `clima_visual` y `escenario`, la respuesta literal promete menos de lo que hace. Cuando el perfil de una opción es muy compuesto, conviene escribir la versión literal mencionando el eje dominante y aceptar que el resto va de arrastre — o partir esa pregunta en dos.

**Idea derivada:** un tercer modo "mixto" que alterne una críptica y una literal en la misma sesión.

---

### Otras

- **Modo 1**: buscar dónde está una película puntual
- Series
- ~~Modo dos personas~~ ✅ hecho en la Etapa 8c
- **Modo tres o más** — el motor ya soporta N personas (`puntuarConjunto` toma un array); solo falta la interfaz
- **Modo mixto de preguntas** — alternar una críptica y una directa en la misma sesión
- Compartir el resultado
- Sumar servicios (Apple TV+ 350, Paramount+ 531, VIX 457 — los IDs ya están relevados)
- Reemplazar `tamano_mundo`, que quedó redundante y el motor nunca elige

---

## Etapa 9 — Estrategia "a fondo" y Apple TV+ ✅

### 9a. Segunda estrategia: A fondo ✅

Idea de Felipe: en vez de sortear 30 y podar, competir **todo el catálogo**, hacer más preguntas y devolver las 3 de mayor afinidad, sorteando los empates.

Se construyó (`crearSesionAfinidad`) y se midió contra la actual antes de decidir nada (`scripts/comparar_estrategias.js`, 600 sesiones):

| | Zapping | A fondo (5 preguntas) |
|---|---|---|
| Afinidad de la ganadora | 77,9 | **84,3** |
| Cuánto le faltó a la mejor posible | 11,3 | **0,0** |
| Cobertura del catálogo | **86,5%** | 47,8% |
| Las 20 más frecuentes acaparan | **8,2%** | 24,3% |
| Primeras preguntas distintas | **41** | 6 |

**Veredicto: conviven.** A fondo gana en lo que promete (ese 0,0 es literal: devuelve *la* mejor coincidencia; el zapping deja 11,3 puntos sobre la mesa porque la mejor muchas veces ni entró en las 30). Zapping gana en variedad y sorpresa. Son momentos distintos.

**Bug encontrado al medir:** en modo a fondo salían solo **3 primeras preguntas distintas** en 600 sesiones. Causa: la ronda 1 siempre evalúa el mismo pool completo, así que el ranking de entropía es idéntico y `elegirPregunta` sorteaba entre el podio fijo. Se cambió a sortear entre **todas las que quedan dentro de 0,04 de la mejor** — si varias parten igual de bien, no hay razón para preferir una. Pasó de 3 a 6, y la cobertura de 34% a 47,8%.

**5 preguntas** es el punto elegido: con 4 la cobertura cae a 37,3%, con 7 se nota la demora sin ganar afinidad.

### 9b. Apple TV+ ✅

Sexto servicio. `Apple TV` (id 350) es el de suscripción; `Apple TV Store` (id 2) es alquiler y queda afuera por el filtro `flatrate`.

**Problema encontrado y corregido:** Apple tiene solo 79 películas en Argentina y casi todas de 2020s. El reparto por bucket (servicio × década) premia a los catálogos repartidos en el tiempo, así que a Apple le tocaban **28** de sus 61 elegibles — alguien que pagara solo Apple se quedaba con un catálogo inusable.

Se agregó un **piso por servicio** (`MINIMO_POR_SERVICIO = 60`) que corre antes del reparto por bucket, del servicio más escaso al más grande. Apple pasó de 28 a **53**.

Etiquetar las 98 películas nuevas costó **USD 0,33** — el cache incremental no volvió a tocar las 800 ya etiquetadas.

Verificado el peor caso (usuario que solo paga Apple, 53 películas): 200/200 sesiones completas en las dos estrategias.

---

## Etapa 10 — Preguntas más intuitivas ✅

Pedido de Felipe: que todas sean más intuitivas. Al revisar el banco aparecieron dos problemas distintos —jerga de cine en el modo directo, y enigmas en el críptico— y eligió atacar **solo el críptico**, manteniendo los dos modos.

**El criterio aplicado:** una pregunta críptica tiene que poder contestarse en un segundo. Si hay que descifrar la metáfora antes de saber qué se quiere, falló, por linda que suene. La prueba: *¿se contesta mirándose a uno mismo, o hay que traducirlo primero?*

| Antes | Ahora |
|---|---|
| ¿Qué se respira en el aire? | Si pudieras estar en otro lugar ahora mismo, ¿dónde? |
| Si la película te tocara la piel, ¿qué temperatura tendría? | ¿Querés entrar en calor o enfriarte? |
| ¿La película mira para arriba o para abajo? | ¿Querés aire o querés encierro? |
| Si tuvieras que colgar un fotograma en la pared, ¿de qué color sería? | ¿De qué color tenés ganas hoy? |
| Alguien tiene un secreto. ¿Qué preferís? | ¿Querés estar adivinando todo el tiempo? |

**32 preguntas reescritas, 28 intactas** — esas 28 ya cumplían el criterio (*¿Cuánta batería mental te queda?*, *¿Vas a mirar el celular?*, *¿Hay celulares en esta película?*).

**Se cambió únicamente `texto` y `label`.** Verificado con un diff independiente contra el commit anterior: **0 perfiles modificados, 0 cambios en el modo directo**. Los 31 textos y 60 labels que cambiaron son todos del modo críptico.

Prueba de que no se rompió nada: el test del motor da exactamente los mismos números que antes (632 películas distintas, 79,0% de cobertura, entropía 0,961). No podía ser de otra forma — el motor lee perfiles, no texto.
