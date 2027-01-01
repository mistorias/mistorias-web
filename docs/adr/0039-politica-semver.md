# ADR 0039: La subida SemVer decide qué se fusiona solo

## Estado

Aceptado. Dónde corre el check y quién lo firma (puntos 3 y "Dos eventos, un solo
resultado") lo reemplaza el [ADR 0042](0042-el-check-de-la-politica-lo-firma-un-app-propio.md);
qué pasa con un `none`, el [ADR 0041](0041-lo-publicado-alerta-y-sube-la-version.md).

## Contexto

Para que un PR del bot llegue a desarrollo sin que una persona lo fusione a mano,
hace falta una regla escrita en código sobre qué puede fusionarse solo y qué
espera. Una funcionalidad nueva no es lo mismo que una corrección: la primera la
revisa una persona, la segunda no necesita ese clic. El mapa del flujo completo
está en el [diagrama](../fabrica.svg); la auditoría de los workflows es el
ADR 0037 y la CSP, el ADR 0038.

## Decisión

### 1. Un check requerido, `politica-semver`

> El workflow que lo corre es ahora `evaluar-politica.yml` (ADR 0042).

`.github/workflows/politica-semver.yml` corre `scripts/check-merge-policy.ts`,
que junta los datos del PR por la API de GitHub y aplica
`evaluateMergePolicy` (`src/lib/release/merge-policy.ts`). Solo opina sobre PRs
del bot; para los de personas y los de Dependabot pasa sin evaluar, siempre que
`CONTENT_BOT_LOGIN` esté definida (§4).

Un PR del bot **espera a una persona** si:

- la subida es **minor o major**: la mayor entre el título del PR (que con squash
  es el commit que queda), cada commit, el tipo del issue que cierra (un
  *Feature* es al menos minor, y el bot no elige ese dato) y los archivos nuevos
  en `src/pages/`, `src/components/` o `src/layouts/` (también el que llega
  renombrado desde otra carpeta);
- toca **rutas protegidas**: workflows, `.claude/`, scripts, configuración de
  build y de pruebas, CSP, gates y el propio clasificador. De un archivo
  renombrado cuentan las dos rutas, la que deja y la que estrena;
- trae commits que no son del bot, o no se puede clasificar (ante la duda,
  decide una persona).

Solo se fusiona sola una subida **`patch`** sin nada de lo anterior.

> Matizado por el ADR 0041: un `none` que solo toca `tests/`, sin cambiar lo
> publicado y sin bajar la mutación, también se fusiona solo.

**`none` también pide a una persona.** `none` es lo que no llega a los lectores
(pruebas, documentos, configuración), y eso no lo hace inofensivo: ahí viven las
barreras del propio pipeline. Un PR del bot que borra o debilita una prueba para
ponerse en verde, o que reescribe un documento que guía a los agentes, es `none`.
Además, el tipo del commit no decide: un título `docs:` que toca `src/` sigue
siendo `none`, y por eso mismo lo revisa una persona. Que `none` espere a una
persona cuesta poco, porque los PRs de una funcionalidad o de una corrección
traen sus pruebas y sus documentos junto al código y ya se clasifican por lo más
alto; un PR de solo pruebas o de solo documentos es raro.

La aprobación vale si es de alguien de la lista de aprobadores (punto 6) y **sobre el
último commit**: empujar de nuevo la invalida. Con el auto-merge activado, GitHub retiene
el PR hasta que el check pase, así que la aprobación hace de clic.

Usa el mismo clasificador que decide la versión (`classifyCommit`), así que la
regla del merge y la del release no pueden divergir.

**Cada repositorio dice qué llega a quien lee.** Aquí un `.md` es documentación y
no sube la versión; en mistorias-contenido un `.md` de `stories/` es lo que se
publica. Quien usa la política desde otro repositorio le pasa sus rutas en variables
de entorno del script, todas como arreglos JSON de globs:

| Variable | Qué dice | En mistorias-contenido |
| --- | --- | --- |
| `POLICY_READER_FACING` | Las únicas rutas que llegan a quien lee; un PR que solo toca otras es `none` | Historias y sus imágenes: corregir una historia es `patch` |
| `POLICY_MINOR_WHEN_ADDED` | Un archivo nuevo aquí es al menos `minor` | Una historia nueva |
| `POLICY_MAJOR_WHEN_REMOVED` | Quitar o renombrar un archivo de aquí es `major`, porque su dirección pública deja de existir | Una historia que se quita o cambia de nombre |
| `POLICY_PROTECTED` | Siempre piden aprobación | Lo que no es una historia |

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

> Reemplazado por el ADR 0042: la reseña también podía correr el workflow del PR, y
> un job del PR podía publicar un check con el mismo nombre.

`pull_request_target` ejecuta el workflow de la rama base, y el script se baja de
la base: un PR no puede reescribir la regla con la que se lo juzga. El job no
ejecuta código del PR; solo lee datos por la API, con permisos de lectura. Su único
secreto es la lista de aprobadores (punto 6), que no es una credencial. La revisión
(`pull_request_review`) usa el workflow del PR, pero cambiar `.github/` ya exige
aprobación, y la persona aprueba viendo ese cambio.

> El workflow reutilizable se retiró: mistorias-contenido tiene su propio
> `evaluar-politica.yml`, que baja el script fijado por SHA (ADR 0042).

El workflow es reutilizable (`workflow_call`): mistorias-contenido lo llamará
fijado por SHA y con sus propias rutas protegidas, para que haya una sola
implementación.

### 4. Sin configurar, todo espera a una persona

La variable de repositorio `CONTENT_BOT_LOGIN` (el login del App, `<slug>[bot]`)
le dice a la política qué PR es del bot. Al principio fue una bandera: sin ella el
check pasaba sin evaluar, para poder fusionar el workflow y marcarlo como requerido
antes de configurarlo. Ya configurada, esa bandera se volvió un riesgo: borrar la
variable apagaba la política sin que nada avisara. Ahora, sin ella, el check queda
en rojo en todo PR (también los de personas y Dependabot, porque no se sabe cuál
es del bot) y solo lo pone en verde una aprobación válida (§6).

### 5. Requisito: una política de eventos de Actions que permita `pull_request_target`

Desde el 2 de diciembre de 2026, GitHub bloquea `pull_request_target` en repositorios
públicos mientras la organización no cree una política de eventos de Actions que lo
permita. Sin ella el workflow ni siquiera arranca: la corrida termina en
`startup_failure` con "No jobs were run" y la anotación "GitHub restricts
`pull_request_target` on public repositories by default". Pasó en mistorias-contenido,
y pasará en mistorias-web con su primer PR.

Se permite, en lugar de cambiar a `pull_request`, porque este es el caso para el que
existe la excepción y cumple lo que la advertencia de GitHub pide: el workflow no
hace checkout del código del PR ni lo ejecuta, su token es de solo lectura y su único
secreto es la lista de aprobadores, que no da acceso a nada. Lo que hace un PR no
confiable con un evento privilegiado es lo que aquí no ocurre.

La política se crea en **ambos** repositorios (mistorias-web y mistorias-contenido),
en la configuración de Actions de la organización o del repositorio. Es una decisión
de seguridad de quien administra la organización, así que no se automatiza: si el
alcance de la política permite limitarla a este workflow, mejor.

### 6. Quién aprueba, y cómo una aprobación hace pasar el check

**Quién puede aprobar.** Una lista explícita: el secreto de repositorio
`POLICY_APPROVERS` (logins separados por coma). Una aprobación cuenta solo si quien la
da está en esa lista, es una cuenta de tipo `User` (no un bot ni una App), tiene permiso
de escritura en el repositorio (`write`, `maintain` o `admin`, que el runner pregunta a
la API) y la dio sobre el último commit. Ser colaborador con escritura no basta: lo
son también personas externas, Apps y agentes, y quien consiga un token con ese
permiso no debe poder aprobar. Cambiar la lista exige ser administrador del
repositorio, y un PR no puede cambiarla. Sin lista, nadie aprueba y el check lo dice.

La lista no se publica. Los logs de Actions de un repositorio público los lee
cualquiera con sesión en GitHub, y GitHub imprime en claro el entorno de cada paso:
por eso la lista es un secreto (sale como `***`) y no una variable. Donde el check
nombra a alguien de la lista, lo enmascara: quedan las dos primeras letras y la
última, con tres asteriscos en medio sea cual sea el largo (`peterpan` → `pe***n`,
`ana` → `an***a`); con dos letras o menos, solo la última (`gc` → `***c`). Cada
repositorio que usa la política define su propio secreto con el mismo nombre.

La asociación de la reseña (`MEMBER`) no decide nada: depende de quién pregunta y para
el token de un workflow una membresía privada no se ve. Se imprime en el log solo para
diagnosticar.

**Qué dice el check.** Cada motivo nombra su causa: el commit y quién lo escribió, y
por cada aprobación que no cuenta, por qué (no está en la lista, es un bot, no tiene
permiso, aprobó otro commit). Si nadie aprobó, dice quiénes pueden hacerlo, enmascarados.

> Reemplazado por el ADR 0042: ya no hay trabajo `reintentar`; una reseña dispara
> "Reseña registrada" y su `workflow_run` vuelve a evaluar.

**Dos eventos, un solo resultado.** El check lo producen `pull_request_target` (al
abrir o cambiar el PR) y `pull_request_review` (al aprobar). GitHub los cuenta por
separado, así que el rojo de la primera ejecución no desaparece porque la segunda
pase. El trabajo `reintentar` corre solo en la reseña y solo si la política pasó:
re-ejecuta la corrida fallida de `pull_request_target`, y su resultado se reemplaza.
Es el único trabajo con `actions: write`. Cada evento tiene su propia cola de
concurrencia, para que la re-ejecución no cancele a la reseña que la pide.

Quien llame al workflow desde otro repositorio tiene que dar `actions: write` en su
llamada, porque un workflow reutilizable no puede tener más permisos que su
llamador.

**Qué deja en el log.** Cada ejecución imprime el bot reconocido, el autor del PR,
el autor de cada commit, quiénes pueden aprobar y cada aprobación vigente con su tipo
de cuenta, su asociación, su permiso y el commit sobre el que se dio. Una decisión
inesperada se explica leyendo el log.

## Consecuencias

- El PR de contenido (`contenido/actualizar`) solo toca el puntero del submódulo y
  `data/story-order.json`, que no son rutas protegidas: con subida patch se fusiona
  solo (el auto-merge lo activa el propio workflow, ADR 0040). El PR de versión
  (`version/subir`) toca `package.json`, que sí lo es, y se fusiona a mano. Cuando se construya su auto-merge se le dará una guardia propia
  (solo ese archivo, solo esa línea) en lugar de aflojar las rutas protegidas.
- Los commits del bot tienen que salir firmados por el App (el login de
  `CONTENT_BOT_LOGIN`). Con la identidad por defecto de git salen como
  `github-actions[bot]`, la política los cuenta como ajenos y pide a una persona
  aunque la subida sea patch. Los workflows del bot lo evitan con
  `scripts/configure_bot_identity.sh`. Un commit de una persona sobre la rama del
  bot tiene el mismo efecto, a propósito.
- Si GitHub tarda en propagar la aprobación, la ejecución de la reseña puede leerla
  tarde y quedar roja unos segundos. Una nueva aprobación, o re-ejecutar el check,
  lo resuelve.
- Un PR del bot con más de 30 commits no se lee commit por commit: queda en rojo
  hasta que lo apruebe una persona, con las mismas condiciones del §6. Ante la duda
  su subida cuenta como major.

## Alternativas descartadas

- **Aprobación obligatoria a nivel de ruleset.** Pediría una persona también para
  los PR de patch del bot, que es justo lo que se quiere evitar.
- **Ejecutar la política con `pull_request`.** El PR podría editar el workflow o
  el script y pasarse a sí mismo. Es la salida que sugiere GitHub, pero aquí
  quita la garantía que justifica el check (ver el punto 5).
- **Verificar enlaces a las fuentes de las historias en CI.** Muchos sitios
  rechazan al bot aunque la noticia exista; da bloqueos falsos.
