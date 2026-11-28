# ADR 0037: Los workflows se auditan como código

## Estado

Aceptado

## Contexto

El objetivo de fondo es que un PR del bot llegue al entorno de desarrollo
(`main`, GitHub Pages) sin que una persona lo fusione a mano, y que producción
siga dependiendo de un tag explícito (CLAUDE.md, "Never deploy without an
explicit instruction"). Para fiarse de eso, lo que hoy se revisa mirando tiene
que pasar a ser un check que falla.

El diagrama de todo el flujo y de los cuatro conjuntos de cambios en que se
construye está en [fabrica.svg](../fabrica.svg). Este ADR cubre el primer paso
del primero (seguridad): que los workflows, que corren con permisos sobre el
repositorio, pasen por un auditor. La CSP y el HTML construido (ADR 0038) y la
política que decide qué se fusiona solo (ADR 0039) van aparte.

Antes de este cambio ningún auditor revisaba los workflows. Había entradas
interpoladas en `run:` (`steps.cambios.outputs.archivos`, `default_branch`,
`page_url`), credenciales que los checkouts dejaban en git sin necesitarlas y un
token del App con todos los permisos de su instalación.

## Decisión

### 1. zizmor y actionlint son checks bloqueantes

El job `workflows` de `ci.yml` corre zizmor (fijado a una versión, en línea y con
el token de solo lectura, para detectar también acciones con vulnerabilidades
conocidas) y actionlint (versión y suma de verificación fijas, porque un binario
descargado sin verificar sería el eslabón flojo de esta cadena).

Las excepciones viven en `.github/zizmor.yml`, cada una con su motivo: los dos
workflows que empujan una rama necesitan el token del App en git, y los que usan
`issue_comment` o `pull_request_target` lo hacen a propósito. Una excepción sin
motivo es una puerta abierta.

### 2. Lo que los workflows cumplen

- Cada entrada llega al script por una variable de entorno, nunca interpolada en
  `run:`.
- Los checkouts usan `persist-credentials: false`, salvo donde un script empuja
  con el token del checkout.
- Todo job tiene `timeout-minutes`.
- El App pide solo `contents` y `pull-requests` (`permission-*`).
- Los jobs que publican artefactos no usan la caché del gestor de paquetes
  (`package-manager-cache: false`), para que una caché envenenada no llegue a lo
  desplegado.
- El auto-merge de Dependabot decide por el autor del PR
  (`pull_request.user.login`) y no por `github.actor`, que cambia con quien
  empuja. `fetch-metadata` ya falla si un commit de la rama no lleva la firma de
  Dependabot.

### 3. Las dependencias nuevas se revisan

`revisar-dependencias` (`dependency-review-action`) bloquea, en los PR, una
dependencia nueva con una vulnerabilidad moderada o peor o con licencia GPL/AGPL
(el repositorio es Apache-2.0). Complementa a `pnpm audit --prod`, que mira lo ya
instalado. Necesita el grafo de dependencias activo en el repositorio.

## Consecuencias

- Un workflow nuevo que viole algo de la sección 2 no pasa la CI.
- Cuando Dependabot sube una acción, el comentario con la versión tiene que
  coincidir con el SHA (`ref-version-mismatch`): una etiqueta móvil como `v1` se
  rechaza.

## Alternativas descartadas

- **Revisar los workflows a ojo.** Es lo que fallaba: nadie vio las entradas
  interpoladas.
- **`dependency-review-action` en mistorias-contenido por ahora.** Responde 403
  mientras el grafo de dependencias no esté activo allá.
