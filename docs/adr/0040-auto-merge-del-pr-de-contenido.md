# ADR 0040: El PR de contenido se fusiona solo cuando la política lo permite

## Estado

Aceptado

## Contexto

`actualizar-contenido.yml` abre cada día un PR que avanza el puntero del submódulo
de mistorias-contenido (y regenera `data/story-order.json`). Hasta ahora una persona
lo fusionaba a mano, aunque el check `politica-semver` (ADR 0039) ya decía que podía
fusionarse solo: su subida es patch y no toca rutas protegidas. GitHub solo fusiona
un PR por su cuenta si alguien le activó el auto-merge, y nadie lo hacía, así que el
PR quedaba verde y esperando un clic que no aportaba revisión.

Fusionar a `main` despliega GitHub Pages, que es el entorno de desarrollo. La
producción (Netlify) sale solo de un tag, y ese sigue siendo una decisión de una
persona.

## Decisión

Al abrir o actualizar el PR, `scripts/open_content_pr.sh` le activa el auto-merge
(`gh pr merge --auto --squash`) con el token del App. Activarlo no fusiona nada:
GitHub espera a que pasen todos los checks requeridos, entre ellos `politica-semver`,
que solo deja pasar sin aprobación una subida patch, sin rutas protegidas y con
todos los commits escritos por el App. Si algo de eso no se cumple (por ejemplo, una
persona empujó un commit a la rama), el PR espera una aprobación de la lista de
`POLICY_APPROVERS`, y con ella se fusiona.

El PR de versión (`version/subir`) no cambia: toca `package.json`, que es ruta
protegida, y se sigue fusionando a mano.

## Consecuencias

- Una historia fusionada en mistorias-contenido llega a GitHub Pages sin clics, con
  la corrida diaria o al lanzar "Actualizar contenido" a mano. La historia ya pasó
  por su propia aprobación en mistorias-contenido, donde una historia nueva es minor.
- El auto-merge lo activa el App, así que el commit que llega a `main` dispara los
  workflows de `push` (el despliegue a GitHub Pages incluido), cosa que no pasaría
  con `GITHUB_TOKEN`.
- Si el auto-merge no se puede activar (por ejemplo, la opción *Allow auto-merge* se
  apagó en el repositorio), la corrida falla y el PR queda abierto: se ve, en lugar
  de esperar en silencio.
- El auto-merge solo espera a los checks **requeridos**. Si `politica-semver` deja
  de serlo en el ruleset de `main`, GitHub fusionaría sin la política y nada
  fallaría. Por eso, antes de activarlo, `scripts/require-status-check.ts` lee las
  reglas de la rama base (`GET /repos/{repo}/rules/branches/{rama}`) y, si el check no
  está entre los requeridos, le quita el auto-merge al PR y hace fallar la corrida.
  Solo ve los rulesets: una protección de ramas clásica no cuenta. Y solo mira en
  ese momento: si el check se quita del ruleset con un PR ya en espera, ese PR
  puede fusionarse sin la política, y recién la corrida siguiente lo nota.

## Alternativas descartadas

- **Activar el auto-merge desde `automerge.yml`**, como con Dependabot. Ese workflow
  corre con `GITHUB_TOKEN`, y una fusión hecha con ese token no dispara el despliegue.
- **Fusionar directamente desde el workflow** (`gh pr merge --squash` sin `--auto`).
  Saltaría la espera por los checks requeridos: el workflow fusionaría antes de que
  la CI y la política terminen.
