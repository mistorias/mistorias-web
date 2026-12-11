# ADR 0039: La subida SemVer decide qué se fusiona solo

## Estado

Aceptado

## Contexto

Para que un PR del bot llegue a desarrollo sin que una persona lo fusione a mano,
hace falta una regla escrita en código sobre qué puede fusionarse solo y qué
espera. Una funcionalidad nueva no es lo mismo que una corrección: la primera la
revisa una persona, la segunda no necesita ese clic. El mapa del flujo completo
está en el [diagrama](../fabrica.svg); la auditoría de los workflows es el
ADR 0037 y la CSP, el ADR 0038.

## Decisión

### 1. Un check requerido, `politica-semver`

`.github/workflows/politica-semver.yml` corre `scripts/check-merge-policy.ts`,
que junta los datos del PR por la API de GitHub y aplica
`evaluateMergePolicy` (`src/lib/release/merge-policy.ts`). Solo opina sobre PRs
del bot; para los de personas y los de Dependabot pasa sin evaluar.

Un PR del bot **espera a una persona** si:

- la subida es **minor o major**: la mayor entre el título del PR (que con squash
  es el commit que queda), cada commit, el tipo del issue que cierra (un
  *Feature* es al menos minor, y el bot no elige ese dato) y los archivos nuevos
  en `src/pages/`, `src/components/` o `src/layouts/`;
- toca **rutas protegidas**: workflows, `.claude/`, scripts, configuración de
  build y de pruebas, CSP, gates y el propio clasificador;
- trae commits que no son del bot, o no se puede clasificar (ante la duda,
  decide una persona).

Solo se fusiona sola una subida **`patch`** sin nada de lo anterior.

**`none` también pide a una persona.** `none` es lo que no llega a los lectores
(pruebas, documentos, configuración), y eso no lo hace inofensivo: ahí viven las
barreras del propio pipeline. Un PR del bot que borra o debilita una prueba para
ponerse en verde, o que reescribe un documento que guía a los agentes, es `none`.
Además, el tipo del commit no decide: un título `docs:` que toca `src/` sigue
siendo `none`, y por eso mismo lo revisa una persona. Que `none` espere a una
persona cuesta poco, porque los PRs de una funcionalidad o de una corrección
traen sus pruebas y sus documentos junto al código y ya se clasifican por lo más
alto; un PR de solo pruebas o de solo documentos es raro.

La aprobación vale si es de `OWNER` o `MEMBER`, no del bot, y **sobre el último
commit**: empujar de nuevo la invalida. Con el auto-merge activado, GitHub retiene
el PR hasta que el check pase, así que la aprobación hace de clic.

Usa el mismo clasificador que decide la versión (`classifyCommit`), así que la
regla del merge y la del release no pueden divergir.

### 2. Un revert hereda la subida de lo que revierte, y revertir una funcionalidad es major

Un revert se clasifica por el pie `This reverts commit <hash>`: hereda la subida
del commit que revierte. Si el original es un `patch`, el revert es `patch`: la
aplicación conserva su funcionalidad.

**Revertir un `minor` o un `major` es `major`.** Una funcionalidad ya publicada es
algo que alguien pudo usar; quitarla rompe ese uso, y eso es lo que SemVer llama un
cambio mayor. Que el original fuera `minor` no rebaja el revert: agregar es
compatible, quitar no lo es.

Si el original no se encuentra, decide una persona. Dentro de un mismo rango de
release, una funcionalidad y su revert se anulan: la versión no sube por algo que
nunca salió (`next-version.ts`).

### 3. Dónde corre

`pull_request_target` ejecuta el workflow de la rama base, y el script se baja de
la base: un PR no puede reescribir la regla con la que se lo juzga. El job no
ejecuta código del PR; solo lee datos por la API, con permisos de lectura y sin
secretos. La revisión (`pull_request_review`) usa el workflow del PR, pero
cambiar `.github/` ya exige aprobación, y la persona aprueba viendo ese cambio.

El workflow es reutilizable (`workflow_call`): mistorias-contenido lo llamará
fijado por SHA y con sus propias rutas protegidas, para que haya una sola
implementación.

### 4. Apagado hasta configurar

La variable de repositorio `CONTENT_BOT_LOGIN` (el login del App, `<slug>[bot]`)
es la bandera. Sin ella el check termina en verde con "La política SemVer no
está configurada": así se puede fusionar y marcar como requerido sin bloquear
ningún PR. Con ella, rige.

### 5. Requisito: una política de eventos de Actions que permita `pull_request_target`

Desde el 2 de diciembre de 2026, GitHub bloquea `pull_request_target` en repositorios
públicos mientras la organización no cree una política de eventos de Actions que lo
permita. Sin ella el workflow ni siquiera arranca: la corrida termina en
`startup_failure` con "No jobs were run" y la anotación "GitHub restricts
`pull_request_target` on public repositories by default". Pasó en mistorias-contenido,
y pasará en mistorias-web con su primer PR.

Se permite, en lugar de cambiar a `pull_request`, porque este es el caso para el que
existe la excepción y cumple lo que la advertencia de GitHub pide: el workflow no
hace checkout del código del PR ni lo ejecuta, su token es de solo lectura y no
recibe secretos. Lo que hace un PR no confiable con un evento privilegiado es lo que
aquí no ocurre.

La política se crea en **ambos** repositorios (mistorias-web y mistorias-contenido),
en la configuración de Actions de la organización o del repositorio. Es una decisión
de seguridad de quien administra la organización, así que no se automatiza: si el
alcance de la política permite limitarla a este workflow, mejor.

## Consecuencias

- El PR de contenido (`contenido/actualizar`) solo toca el puntero del submódulo y
  `data/story-order.json`, que no son rutas protegidas: con subida patch se fusiona
  solo. El PR de versión (`version/subir`) toca `package.json`, que sí lo es, y se
  fusiona a mano. Cuando se construya su auto-merge se le dará una guardia propia
  (solo ese archivo, solo esa línea) en lugar de aflojar las rutas protegidas.
- Los commits del bot tienen que salir firmados por el App (el login de
  `CONTENT_BOT_LOGIN`). Con la identidad por defecto de git salen como
  `github-actions[bot]`, la política los cuenta como ajenos y pide a una persona
  aunque la subida sea patch. Los workflows del bot lo evitan con
  `scripts/configure_bot_identity.sh`. Un commit de una persona sobre la rama del
  bot tiene el mismo efecto, a propósito.
- Si GitHub tarda en propagar la aprobación, el check puede quedar rojo unos
  segundos tras aprobar. Re-ejecutarlo lo resuelve.
- Un PR del bot con 30 o más commits siempre pasa por una persona.

## Alternativas descartadas

- **Aprobación obligatoria a nivel de ruleset.** Pediría una persona también para
  los PR de patch del bot, que es justo lo que se quiere evitar.
- **Ejecutar la política con `pull_request`.** El PR podría editar el workflow o
  el script y pasarse a sí mismo. Es la salida que sugiere GitHub, pero aquí
  quita la garantía que justifica el check (ver el punto 5).
- **Verificar enlaces a las fuentes de las historias en CI.** Muchos sitios
  rechazan al bot aunque la noticia exista; da bloqueos falsos.
