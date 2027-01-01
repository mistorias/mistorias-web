# ADR 0041: Lo publicado no fusiona un `none`: lo delata y sube la versión

## Estado

Aceptado e implementado, por partes:

| Parte | Qué entra |
|---|---|
| 1 | El job "Comparar lo publicado" (decisión 1), solo informativo |
| 2 | El job "Comparar la mutación" para PRs que solo tocan `tests/` (decisión 3) |
| 3 | La política lee las dos comparaciones (decisiones 2 a 4) |
| 4 | La misma comparación en `subir-version` (decisión 5) |

## Contexto

`politica-semver` (ADR 0039) clasifica un PR del bot según sus commits. Los tipos
`docs`, `ci`, `style` y `test`, y las rutas que no llegan al lector, dan `none`, y
un `none` espera a una persona. El tipo de commit lo escribe quien hace el cambio,
así que no prueba nada: un `style:` o un `test:` que toca `src/` puede cambiar una
página.

Se evaluó que un `none` que cambia lo publicado contara como `patch` y se
fusionara solo. Se descartó: un PR malintencionado solo tendría que rotularse
`none` y cambiar el sitio para fusionarse sin nadie. El rótulo equivocado no es un
error menor que se corrige solo; es la señal de que el bot está mal o de que
alguien intenta colar algo.

Analogía: la caja dice "papeles", pero pesa como una herramienta. No se deja pasar
como herramienta: se llama al encargado.

## Decisión

1. **Se compara lo publicado.** En cada PR, el job "Comparar lo publicado" de
   `ci.yml` compila la base y la cabeza con `DEPLOY_TARGET=netlify` y compara los
   dos `dist/` archivo por archivo (`src/lib/release/dist-diff.ts`). El resultado
   queda como artefacto, `dist-comparison`. Se usa netlify porque es lo que se
   publica y porque su build es reproducible: el mismo commit, compilado dos veces,
   da los mismos 260 archivos. El de development sortea la palabra del logotipo
   (issue #28) y siempre parecería distinto.
2. **Un `none` que cambia lo publicado es una alerta.** El check queda en rojo con
   el título "Alerta: un `none` cambia lo publicado", y se abre un issue con la
   etiqueta `alerta-seguridad` que nombra el PR y los archivos de `dist/` que
   cambiaron. Solo la aprobación de una persona lo destraba.
3. **Un `none` de solo tests se fusiona solo si la mutación no baja.** El job
   "Comparar la mutación" corre Stryker sobre los archivos de `src/` que esos tests
   alcanzan, en la base y en la cabeza (`src/lib/release/mutation-comparison.ts`).
   Si el puntaje se mantiene o sube y lo publicado no cambia, el PR se fusiona
   solo: un test nuevo agrega red. Si tests y otros archivos cambian juntos, la
   mutación no se compara y decide una persona.

   > Ampliado por el issue #343: también es un test el `src/lib/**/*.spec.ts` que vive
   > junto a su módulo. Lo decide `isTestFile` (`src/lib/release/version-bump.ts`), la
   > misma función para la versión, la política y esta comparación. Las rutas
   > protegidas siguen mandando: el spec de un gate o de `src/lib/content/`,
   > `release/` o `security/` siempre pide aprobación.

4. **Todo otro `none` pide aprobación**, cambie o no lo publicado. La documentación
   (`docs/**`, todo `*.md`) y los documentos que guían a los agentes pasan además a
   ser rutas protegidas, así que también la piden con cualquier otra subida.
5. **`subir-version` hace la misma comparación**, entre el `dist/` del último tag y
   el de `main`. Si difieren y los commits dicen `none`, la versión sube `patch`:
   un `none` que una persona aprobó y que cambió el sitio sí es una versión nueva.
   Solo se compara cuando los commits dicen `none`, en un job sin secretos, porque
   compilar ejecuta código de las dependencias. Los dos builds usan la misma
   `SITE_VERSION`: `/acerca` muestra la versión, y ese número no es un cambio.

La política espera a las comparaciones cuando las necesita: corre también al
terminar "Verificación" y, mientras tanto, deja el check en curso. Cómo corre y
quién publica su check está en el ADR 0042.

## Consecuencias

- Cada PR compila dos veces más, y un PR de solo tests corre Stryker dos veces. Son
  unos minutos, en paralelo con el resto de CI.
- El comparador y el script de la mutación salen de la base, así que el PR no puede
  cambiar cómo se lo compara. Los artefactos los produce código del PR; la política
  los lee como datos con forma fija y solo toma un booleano y un veredicto.
- **Un bot comprometido puede falsear las comparaciones**, porque el build y los
  tests que las producen son suyos. Falsear "no cambió lo publicado" solo esconde
  la alerta: el `none` sigue pidiendo aprobación. Falsear "la mutación se mantiene"
  sí importa: un PR de solo tests podría debilitar pruebas y fusionarse solo. Las
  alternativas para ese caso siguen en el issue #319.
- Un test fusionado corre después en `main`, incluida la mutación nocturna, que
  puede publicar en GitHub Pages. Es el mismo alcance que ya tiene un `patch` que se
  fusiona solo.

## Alternativas descartadas

- **Que un `none` que cambia lo publicado cuente como `patch` y se fusione solo.**
  Convierte el rótulo en una llave: basta con rotular `none` para pasar sin nadie.
- **Que todo `none` cuente siempre como `patch`.** Sube la versión por cambios que
  nadie lee, y pierde el filtro que hoy da `none`: que una persona mire la
  configuración y la documentación.
- **Decidir por las rutas tocadas.** Una ruta de `src/` no dice si el cambio llega al
  HTML; el artefacto sí.
