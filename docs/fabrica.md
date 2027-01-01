# La fábrica: cómo llega un cambio al sitio

Este documento explica el camino que sigue una historia o un cambio de código
desde que alguien lo propone hasta que se publica, y qué reglas deciden
cuándo ese camino avanza solo y cuándo espera a una persona. Las decisiones de
detalle viven en los ADR que se enlazan; aquí está la vista de conjunto.

## La idea en una analogía

Es una línea de ensamblaje con estaciones de control. El operario (el bot)
arma la pieza, las estaciones (los checks de CI) la miden, y el operario no
tiene la llave del tablero: no puede cambiar umbrales, checks ni workflows sin
que pase una persona. Lo pequeño y verificable avanza solo hasta el entorno de
desarrollo. Lo que cambia lo que la lectora ve, o toca la propia línea, espera
a alguien del equipo. Y producción se publica solo cuando una persona lo decide.

## Dos entornos

| Entorno | Dónde | Cómo se despliega | Quién lo decide |
| --- | --- | --- | --- |
| Desarrollo | GitHub Pages | Cada commit en `main` | Las reglas de fusión (abajo) |
| Producción | Netlify (mistorias.pe) | Una etiqueta de versión (tag `v<versión>`) | Siempre una persona |

Producción queda fuera del automatismo por costos: los despliegues a Netlify
salen de una cuenta con créditos mensuales limitados, así que se hacen de forma
planificada y cuándo hacerlos es criterio de quienes administran Mistorias. El
tag es el único paso que la fábrica nunca da. El detalle está en
[CLAUDE.md](../CLAUDE.md#who-merges-to-main-and-who-tags).

## El mapa completo

![Flujo de la fábrica de Mistorias](fabrica.svg)

El diagrama muestra el flujo de destino, por carriles: la persona, el bot, las
estaciones de control, la fusión, desarrollo y producción. El color de cada
estación indica el conjunto de trabajo que la construye:

| Conjunto | Qué trae | Estado |
| --- | --- | --- |
| 1 · Seguridad | Auditoría de workflows (zizmor, actionlint), CSP única, revisión del HTML construido, revisión de dependencias nuevas, `politica-semver` | Hecho ([ADR 0037](adr/0037-auditoria-de-workflows.md), [ADR 0038](adr/0038-csp-unica-y-html-construido.md), [ADR 0039](adr/0039-politica-semver.md)) |
| 2 · Funcional, accesibilidad y rendimiento | Pruebas de punta a punta con Serenity.js y Playwright (las esenciales marcadas `@smoke`), axe, teclado, contraste, reflow, Lighthouse | Pendiente ([#301](https://github.com/mistorias/mistorias-web/issues/301), [#302](https://github.com/mistorias/mistorias-web/issues/302), [#303](https://github.com/mistorias/mistorias-web/issues/303)) |
| 3 · Mantenimiento | Colores solo en tokens, código sin uso, dependencias entre capas, tamaño de documentos, títulos de PR | Pendiente ([#304](https://github.com/mistorias/mistorias-web/issues/304)) |
| 4 · Fábricas | Rollback preparado con cada cambio, fábrica de historias y de funcionalidades disparadas desde el Project | Pendiente ([#305](https://github.com/mistorias/mistorias-web/issues/305), [#306](https://github.com/mistorias/mistorias-web/issues/306)) |

La configuración que esos conjuntos piden en GitHub (CodeQL, secret scanning y
similares) está reunida en [#307](https://github.com/mistorias/mistorias-web/issues/307).
Del conjunto 4 ya funciona una pieza: el PR diario de contenido se fusiona solo
([ADR 0040](adr/0040-auto-merge-del-pr-de-contenido.md)).

## Las reglas de fusión

Todo PR del bot lleva el check requerido `politica-semver`. El check no
aprueba ni fusiona: lee qué tanto cambia el PR y dice si puede entrar a `main`
solo o si necesita a una persona.

Lo publica `evaluar-politica.yml`, que siempre corre el workflow y el script de
`main`, nunca los del PR, y lo firma un GitHub App propio. El ruleset exige el
check de ese App, así que un PR no puede fabricarlo con un job del mismo nombre
([ADR 0042](adr/0042-el-check-de-la-politica-lo-firma-un-app-propio.md)). Se
vuelve a evaluar al abrir o cambiar el PR, al terminar la CI y al llegar una
reseña.

![Reglas de fusión de politica-semver](politica-semver.svg)

### Cuánto cambia un PR: la subida SemVer

La subida sale de [Conventional Commits](https://www.conventionalcommits.org/es/)
con el mismo clasificador que calcula la versión del sitio
(`src/lib/release/version-bump.ts`), así que la regla de fusión y la de la
versión no pueden divergir. Se toma la mayor entre el título del PR, cada
commit y dos señales que el bot no elige: el tipo del issue que el PR cierra
(un *Feature* es al menos `minor`) y los archivos nuevos (abajo):

| Subida | Qué significa | Ejemplo |
| --- | --- | --- |
| `none` | No cambia nada que la lectora vea | Un ADR, un test, un workflow |
| `patch` | Corrige o actualiza sin agregar funcionalidad | El puntero del contenido, un `fix` |
| `minor` | Agrega algo nuevo | Un `feat`, un archivo nuevo en `src/pages/`, `src/components/` o `src/layouts/` |
| `major` | Rompe algo que existía | Un `feat!`, o un commit que llega a la lectora y no sigue la convención |

Un revert hereda la subida de lo que revierte, porque le cambia a la lectora
lo mismo que el cambio original, al revés. La excepción: revertir un `minor` o
un `major` cuenta como `major`, porque quita algo que ya estaba publicado.

### Cuándo pasa solo

Un PR del bot pasa sin aprobación por uno de dos caminos. El primero, si se
cumplen las tres condiciones:

1. su subida es `patch`;
2. no toca ninguna ruta protegida (workflows, `.claude/`, `CLAUDE.md`,
   configuración de los checks, `package.json` y el lockfile, entre otras; la
   lista está en `scripts/check-merge-policy.ts`);
3. todos sus commits los escribió el bot. Un commit de una persona en la rama
   ya no es "el operario armando la pieza".

El segundo, si es `none`, solo cambia archivos de `tests/`, lo publicado no
cambia y la mutación de lo que esas pruebas cubren se mantiene o sube. Lo miden
dos jobs de la CI, "Comparar lo publicado" y "Comparar la mutación", y el check
espera a que terminen ([ADR 0041](adr/0041-lo-publicado-alerta-y-sube-la-version.md)).

Cualquier otro `none` espera a una persona aunque parezca inofensivo: lo que no
llega a la lectora (documentos, configuración, workflows) es justo donde viven
las barreras de la propia línea. Por eso `docs/` y todo archivo `.md` son rutas
protegidas.

### Cuando un `none` cambia lo publicado: alerta

Un PR cuyos commits dicen `none` pero cambia el sitio construido está mal
rotulado. Puede ser un bot que se equivocó o alguien que intenta colar un
cambio. El check queda en rojo con el título "Alerta: un none cambia lo
publicado" y abre un issue con la etiqueta `alerta-seguridad`, una sola vez por
PR. El issue no copia texto del PR. Lo que corresponde es revisar el bot antes
de aprobar nada.

Un PR con más de 30 commits no se lee commit por commit: el check queda en rojo
aunque sea `patch`, y lo pone en verde una aprobación válida, como a cualquier
otro que la necesite.

### Cuándo espera a una persona

En cualquier otro caso el check queda en rojo, dice en su resumen qué lo
detiene y espera una aprobación válida. Cuenta como válida la aprobación que
cumple todo esto:

- quien aprueba está en el secreto `POLICY_APPROVERS`;
- es una cuenta de persona, no un bot ni una organización;
- tiene permiso de escritura en el repositorio;
- aprobó el último commit del PR, no uno anterior;
- no es el propio bot.

La lista va en un secreto y no en una variable porque los registros de Actions
son públicos: en los registros los nombres salen enmascarados (`peterpan` se
lee `pe***n`). Al llegar la aprobación, el workflow "Reseña registrada" termina y
eso vuelve a evaluar la política: el check queda en verde sin que nadie lo
relance a mano.
El porqué de cada condición está en el [ADR 0039](adr/0039-politica-semver.md).

Los PR de personas y de Dependabot pasan este check sin evaluarlo: para ellos
rigen la revisión de siempre y `automerge.yml`. La excepción es que falte la
variable `CONTENT_BOT_LOGIN`: sin ella no se sabe qué PR es del bot, y todo PR
espera a una persona.

### Quién aprieta el botón de fusionar

Con el check en verde, el PR todavía tiene que fusionarse:

| PR | Rama | Cómo se fusiona |
| --- | --- | --- |
| Contenido | `contenido/actualizar` | El workflow le activa el auto-merge al abrirlo: GitHub lo fusiona en cuanto pasan los checks requeridos ([ADR 0040](adr/0040-auto-merge-del-pr-de-contenido.md)) |
| Versión | `version/subir` | Toca `package.json`, que es ruta protegida: siempre necesita aprobación, y quien aprueba también lo fusiona ([ADR 0027](adr/0027-subida-automatica-de-version.md)) |

## El recorrido de una historia hoy

1. La historia se redacta y valida en
   [mistorias-contenido](https://github.com/mistorias/mistorias-contenido),
   donde rige la misma política: una historia nueva es `minor` y espera la
   aprobación de una persona.
2. Cada día, `actualizar-contenido.yml` avanza el submódulo, regenera
   `data/story-order.json`, comprueba que el build pasa y abre o actualiza el
   PR `contenido/actualizar`. También se puede lanzar a mano (*Run workflow*).
3. Ese PR es `patch`, no toca rutas protegidas y sus commits son del bot:
   `politica-semver` lo deja pasar y GitHub lo fusiona solo.
4. El commit en `main` despliega GitHub Pages: la historia ya está en
   desarrollo, sin clics.
5. Cada noche, `subir-version.yml` propone la versión siguiente en
   `version/subir` ([cómo la decide](#cómo-se-decide-la-versión-siguiente)). Una
   persona lo aprueba y lo fusiona.
6. Una persona pone el tag `v<versión>` y Netlify publica en producción. Los
   pasos están en [CONTRIBUTING.md](../CONTRIBUTING.md#cortar-un-release).

### Cómo se decide la versión siguiente

Mandan los commits. Solo si todos dicen `none` se compara el sitio del último
tag con el de `main`: si difieren, algo llegó a la lectora sin que ningún commit
lo dijera, y la versión sube `patch`
([ADR 0041](adr/0041-lo-publicado-alerta-y-sube-la-version.md)).

![Cómo se decide la versión siguiente](subir-version.svg)

## Dónde viven las llaves

Cada credencial está en su propia caja fuerte (un *environment* de GitHub), y
cada caja solo se abre desde la rama o el tag que le corresponde. Un workflow
que corre desde otra referencia no la recibe: GitHub detiene el job antes de
empezar.

![Dónde vive cada credencial y desde dónde se lee](secretos.svg)

La regla y sus razones están en el
[ADR 0043](adr/0043-los-secretos-viven-en-environments-restringidos.md). Falta mudar
`CLAUDE_CODE_OAUTH_TOKEN`, que se decide en
[#344](https://github.com/mistorias/mistorias-web/issues/344).

## Lo que sostiene la fábrica fuera del código

Estas piezas viven en la configuración de GitHub, no en el repositorio. La
columna de la derecha dice qué pasa si una falta. El check requerido se
verifica solo al activar el auto-merge: si alguien lo quita del ruleset con un
PR de contenido ya en espera, ese PR puede fusionarse sin la política, y recién
la corrida siguiente lo nota.

| Pieza | Dónde | Para qué | Si falta |
| --- | --- | --- | --- |
| Variable `CONTENT_BOT_LOGIN` | Variables del repositorio | Le dice a `politica-semver` quién es el bot | El check queda en rojo en todo PR hasta que lo apruebe una persona |
| `politica-semver` como check requerido | Ruleset de `main` | Que el auto-merge espere a la política | Falla la corrida de "Actualizar contenido" antes de activar el auto-merge, y el PR queda abierto sin él |
| Variable `CONTENT_BOT_CLIENT_ID` | Variables del repositorio | El bot se autentica como GitHub App, para que sus PR disparen la CI | Falla la corrida del workflow al pedir el token |
| Environment `bot-contenido`, con el secreto `CONTENT_BOT_PRIVATE_KEY` | Settings → Environments, restringido a la rama `main` | La llave del bot solo llega a corridas desde `main` ([ADR 0043](adr/0043-los-secretos-viven-en-environments-restringidos.md)) | Igual que la fila anterior |
| Environment `production`, con el secreto `NETLIFY_AUTH_TOKEN` | Settings → Environments, restringido a la rama `main` y a los tags `v*` | El token de Netlify solo llega a un release ([ADR 0043](adr/0043-los-secretos-viven-en-environments-restringidos.md)) | Falla el despliegue a producción; el sitio publicado no cambia |
| Secreto `POLICY_APPROVERS` | Secretos del repositorio (también en mistorias-contenido) | Quiénes pueden aprobar | El check lo dice: "falta el secreto POLICY_APPROVERS" |
| *Allow auto-merge* | Settings → General | Que GitHub fusione cuando los checks pasan | Falla la corrida de "Actualizar contenido" y el PR queda abierto |
| GitHub App "política de Mistorias" | Settings → GitHub Apps, instalado en mistorias-web y mistorias-contenido | Firma el check y abre los issues de alerta ([ADR 0042](adr/0042-el-check-de-la-politica-lo-firma-un-app-propio.md)) | Falla `evaluar-politica` al pedir el token, y el check queda sin publicar: los PR del bot no se fusionan |
| Environment `politica`, con la variable `POLICY_APP_CLIENT_ID` y el secreto `POLICY_APP_PRIVATE_KEY` | Settings → Environments, restringido a `main` (también en mistorias-contenido) | La llave del App solo llega a corridas desde `main` | Igual que la fila anterior |
| Fuente del check `politica-semver`: el App de la política | Ruleset de `main` | Que solo cuente el check que firma ese App | Si la fuente es GitHub Actions, ningún job publica ese check y todo PR queda bloqueado |
| Etiqueta `alerta-seguridad` | Issues → Labels | Marca los issues de alerta, y con ella se evita repetir uno | Se crea antes de fusionar [#322](https://github.com/mistorias/mistorias-web/pull/322); sin ella, el caso no está probado |
| Política de eventos de Actions que permita `pull_request_target` | Organización | Que `politica-semver` arranque en un repositorio público ([ADR 0039](adr/0039-politica-semver.md), §5) | El workflow no llega a arrancar |
