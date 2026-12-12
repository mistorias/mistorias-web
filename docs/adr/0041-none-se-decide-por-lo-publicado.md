# ADR 0041: Un PR `none` se decide por lo que cambia en lo publicado

## Estado

Aceptado. Se implementa por partes, en PRs apilados; hasta el último, la
política sigue rigiendo como dice el ADR 0039:

| Parte | Qué entra |
|---|---|
| 1 | El job "Comparar lo publicado" (decisión 1), solo informativo |
| 2 | El job "Comparar la mutación" para PRs que solo tocan `tests/` |
| 3 | `politica-semver` con `workflow_run` y las reglas de `none` (decisiones 2 a 4) |
| 4 | La misma comparación en `subir-version` (decisión 5) |

## Contexto

`politica-semver` (ADR 0039) clasifica un PR del bot según sus commits. Los tipos
`docs`, `ci`, `style` y `test`, y las rutas que no llegan al lector, dan `none`, y
hasta ahora `none` siempre esperaba a una persona. Eso tiene dos problemas:

- **El tipo de commit no prueba nada.** Un `style:` o un `test:` que toca `src/`
  puede cambiar una página, y con `none` la versión no sube aunque el sitio sí
  cambió. SemVer pide una versión nueva por cada cambio en lo publicado.
- **Esperar a una persona por todo `none` es caro.** Un test nuevo, que solo
  agrega red, queda frenado igual que un cambio de configuración.

Analogía: hoy el guardia decide por la etiqueta de la caja. La decisión es pesarla.

## Decisión

1. **Se compara lo publicado.** En cada PR, el job "Comparar lo publicado" de
   `ci.yml` compila la base y la cabeza con `DEPLOY_TARGET=netlify` y compara los
   dos `dist/` archivo por archivo (`src/lib/release/dist-diff.ts`). El resultado
   queda como artefacto, `dist-comparison`. Se usa netlify porque es lo que se
   publica y porque su build es reproducible: el mismo commit, compilado dos veces,
   da los mismos 260 archivos. El de development sortea la palabra del logotipo
   (issue #28) y siempre parecería distinto.
2. **`none` que cambia lo publicado pasa a `patch`**, y el log de la política lo
   dice. A partir de ahí rige la regla de `patch`.
3. **`none` que no cambia lo publicado:**
   - si solo toca `tests/` y el puntaje de mutación de los archivos de `src/` que
     esos tests importan se mantiene o sube (base contra cabeza), se fusiona solo;
   - si no toca rutas protegidas, se fusiona solo. La documentación (`docs/**`,
     `*.md`) y los documentos que guían a los agentes pasan a ser rutas protegidas;
   - en cualquier otro caso, pide aprobación.
4. **La política espera a la comparación.** CI y `politica-semver` arrancan a la vez,
   y el build tarda minutos. Por eso la evaluación corre con `workflow_run` cuando
   termina "Verificación", desde la rama base, y publica el check `politica-semver`
   sobre el último commit del PR por la API. Un job disparado por `workflow_run`
   queda asociado al commit de la rama base, no al del PR.
5. **`subir-version` hace la misma comparación**, entre el `dist/` del último tag y
   el de `main`. Si difieren y los commits dicen `none`, la versión sube `patch`.
   Así un `docs:` que cambió una página no deja la versión atrás aunque se haya
   fusionado con ese título.

## Consecuencias

- Cada PR compila dos veces más (unos minutos, en paralelo con el resto de CI).
- El artefacto lo produce código del PR, y la política, que tiene privilegios, lo
  lee. Se lee como dato estricto (JSON con forma fija), nunca como comando. El
  comparador sale de la base, así que el PR no puede cambiar cómo se lo compara.
- **Un bot comprometido puede falsear el resultado**, porque el build y los tests que
  lo producen son suyos. Falsear "no cambió lo publicado" casi no le da nada: lo
  que no toca rutas protegidas se fusiona solo siendo `none` o `patch`, y la versión
  la recalcula `subir-version` desde `main`. Falsear "la mutación se mantiene" sí
  importa: le permitiría debilitar tests sin que nadie lo vea. Las alternativas para
  cerrar ese hueco están en el issue #319.
- El check requerido `politica-semver` lo publica la política por la API con el
  token de GitHub Actions, la misma app que el ruleset ya exige, así que el ruleset
  no cambia. Desaparece el job `reintentar`: el check más reciente con ese nombre
  reemplaza al anterior.

## Alternativas descartadas

- **Que `none` cuente siempre como `patch`.** Simplifica, pero sube la versión por
  cambios que nadie lee, y pierde el filtro que hoy da `none`: que una persona mire
  la configuración y la documentación.
- **Decidir por las rutas tocadas.** Una ruta de `src/` no dice si el cambio llega al
  HTML; el artefacto sí.
- **Hacer que la política espere en un bucle.** Ocupa un runner sin hacer nada y
  depende de un tiempo máximo arbitrario. `workflow_run` espera sin costo.
