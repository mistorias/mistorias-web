# Guía de Contribución

Este documento explica cómo configurar tu entorno de desarrollo y las estándares que rigen la contribución a mistorias-web.

## Antes de Comenzar

Lee estos documentos para alinear tu trabajo con los principios del proyecto:

- **[docs/STANDARDS.md](docs/STANDARDS.md)** — Estándares de código (SOLID, clean code, TDD), convenciones de commits (conventional commits, atomic, preemptive), y estándares de PRs.
- **[Mistorias Esencia de Marca](https://github.com/mistorias/mistorias-esencia-de-marca)** — Principios de marca (empatía, transparencia, empoderamiento, claridad) que guían todo el trabajo.

## Idioma

El proyecto escribe en dos idiomas y cada uno tiene su lugar. La regla corta:
**el código se lee en inglés; todo lo que explica el código se lee en
castellano peruano.**

- **Inglés:** identificadores, nombres de archivos, claves de frontmatter,
  mensajes de error del build, y todo `src/lib/` y los tests.
- **Castellano, por excepción:** el nombre de los componentes, páginas y layouts
  de Astro y sus props (lo de adentro va en inglés), las rutas públicas y el texto
  que ve quien lee.
- **Castellano peruano:** comentarios, commits, PR y documentos.

El detalle, los ejemplos y el criterio para los tests están en
[docs/IDIOMA.md](docs/IDIOMA.md).

## Requisitos Previos

### Node.js y nvm

La versión de Node.js se define en `.nvmrc` (verifica el archivo para la versión exacta).

**Para Linux y macOS:**

Instala [nvm](https://github.com/nvm-sh/nvm), luego:

```bash
nvm install
nvm use
```

**Para Windows:**

Instala [nvm-windows](https://github.com/coreybutler/nvm-windows), luego, en WSL, en GitBash u otro terminal Bash en tu máquina:

```bash
nvm install $(cat .nvmrc)
nvm use $(cat .nvmrc)
```

### Gestor de Paquetes (pnpm)

La versión de pnpm se define en el campo `packageManager` de `package.json`.

Recomendamos instalarlo con npm:

```bash
npm install -g pnpm
```

(Si usas corepack, también funciona, pero este proyecto documenta y soporta oficialmente npm.)

## Configuración Inicial

```bash
git clone https://github.com/mistorias/mistorias-web.git
cd mistorias-web
git submodule update --init --recursive
pnpm install
```

## Desarrollo Local

### Dev Server (Hot-Reload)

```bash
pnpm dev
```

El sitio estará disponible en `http://localhost:4321` y se actualizará automáticamente cuando edites archivos.

### Construcción y Validación

```bash
pnpm build      # Construye y valida tipos
pnpm astro check  # Solo validación de tipos sin build
```

### Tests

```bash
pnpm test       # Ejecuta todos los tests
pnpm test tests/content-flow.spec.ts  # Ejecuta un test específico
```

`pnpm test` mide además la cobertura y falla si no supera el 90%, igual que en
CI: la tabla al final de la corrida dice en cuánto quedó y qué archivo la está
bajando. Ver [Control de cobertura](docs/STANDARDS.md#control-de-cobertura).

## Desarrollo en Docker

Para desarrollar en un contenedor que replica el entorno de despliegue:

### Construir la imagen

```bash
docker build -t mistorias-web-dev .
```

### Ejecutar en modo interactivo (desarrollo activo)

Si necesitas ver los logs en tiempo real y control sobre el contenedor:

```bash
docker run --rm -it \
  -p 4321:4321 \
  -v "$(pwd):/workspace" \
  -v mistorias-web-node-modules:/workspace/node_modules \
  -v mistorias-web-astro-cache:/workspace/.astro \
  mistorias-web-dev
```

El servidor estará disponible en `http://localhost:4321/mistorias-web` (nota el base path `/mistorias-web` por la configuración de GitHub Pages).

Presiona `Ctrl+C` para detener el contenedor.

### Ejecutar en background (desarrollo pasivo)

Si prefieres que el contenedor corra en segundo plano:

```bash
docker run -d --name mistorias-web-dev \
  -p 4321:4321 \
  -v "$(pwd):/workspace" \
  -v mistorias-web-node-modules:/workspace/node_modules \
  -v mistorias-web-astro-cache:/workspace/.astro \
  mistorias-web-dev
```

Ver logs: `docker logs -f mistorias-web-dev`  
Detener: `docker stop mistorias-web-dev`  
Reanudar: `docker start mistorias-web-dev`  
Eliminar: `docker rm mistorias-web-dev`

### Otros comandos

Para ejecutar `build` o `test` dentro del contenedor:

```bash
# Build
docker run --rm \
  -v "$(pwd):/workspace" \
  -v mistorias-web-node-modules:/workspace/node_modules \
  -v mistorias-web-astro-cache:/workspace/.astro \
  mistorias-web-dev pnpm build

# Tests
docker run --rm \
  -v "$(pwd):/workspace" \
  -v mistorias-web-node-modules:/workspace/node_modules \
  mistorias-web-dev pnpm test
```

## Contenido por Submodulo

El contenido editorial vive en un repositorio separado: [`mistorias-contenido`](https://github.com/mistorias/mistorias-contenido)

Este sitio incluye ese repo como un **git submodule** en `content/mistorias-contenido/`.

### Cómo contribuir contenido

1. Haz cambios y abre un PR en [`mistorias-contenido`](https://github.com/mistorias/mistorias-contenido)
2. Una vez fusionado, no hace falta tocar este repo: cada día el workflow
   `actualizar-contenido.yml` avanza el submódulo y abre un PR que se fusiona
   solo a `main` cuando pasan los checks. Para no esperar a la corrida diaria,
   lánzalo a mano desde Actions (*Run workflow*)
3. GitHub Pages (desarrollo) se despliega con el contenido nuevo. Producción
   espera un tag (ver [Cortar un release](#cortar-un-release))

Cómo decide la fábrica qué se fusiona solo y qué espera a una persona está en
[docs/fabrica.md](docs/fabrica.md).

### Inicializar submodule después de clonar

Si al clonar el repo el submodulo no se inicializa automáticamente:

```bash
git submodule update --init --recursive
```

## Cache del orden cronológico de historias

`data/story-order.json` es el cache versionado del orden de publicación de
las historias, que usa la navegación anterior/siguiente de cada página de
historia (issue #34, ver [ADR 0028](docs/adr/0028-cache-versionado-orden-cronologico-historias.md)).
Se commitea junto con el contenido: no está en `.gitignore`.

Regenéralo después de agregar, quitar, renombrar o cambiarle la fecha a una
historia:

```bash
pnpm story-order                 # regenera solo si el orden cambió
pnpm story-order -- --rebuild    # regenera siempre, sin importar si cambió
```

Si te olvidas de correrlo, `pnpm dev` y `pnpm build` se detienen con el
mensaje "Run `pnpm story-order` and commit the result": el campo `latest` de
ese archivo decide a qué historia lleva `/ultima`, y un valor desfasado la
mandaría a la de la semana pasada sin que nada fallara (ver
[ADR 0025](docs/adr/0025-redireccion-a-la-ultima-historia.md)). Commitea el
cache actualizado junto con el cambio de contenido.

## Flujo de Contribución de Código

1. Crea una rama descriptiva: `git checkout -b feat/descripcion-breve` o `fix/descripcion-breve`
2. Realiza tus cambios siguiendo los estándares de código en [docs/STANDARDS.md](docs/STANDARDS.md)
3. Asegúrate de que:
   - `pnpm build` pasa sin errores
   - `pnpm test` pasa
   - `pnpm astro check` no reporta errores de tipo
4. Haz commits atómicos siguiendo [convenciones de commits en docs/STANDARDS.md](docs/STANDARDS.md#estándares-de-commits)
5. Abre un PR contra `main` con descripción siguiendo [estándares de PR en docs/STANDARDS.md](docs/STANDARDS.md#estándares-de-pull-requests)
6. El workflow de Verificación (`.github/workflows/ci.yml`) corre en tu PR: tests con cobertura, type check, build y `pnpm audit --prod`. El paso de tests es bloqueante si la cobertura no supera el 90%, y el resumen del job muestra en cuánto quedó. El paso de audit también es bloqueante a propósito, así que una advisory nueva en una dependencia pone el PR en rojo aunque no la hayas introducido tú
7. Una vez disponibles los cambios en `main`, el sitio se despliega a GitHub Pages (desarrollo). La Publicación a producción ocurre solo al empujar una etiqueta de versión — ver [CONTEXT.md](CONTEXT.md). El recorrido completo, con las reglas que deciden qué PR del bot se fusiona solo, está en [docs/fabrica.md](docs/fabrica.md)

### Cortar un release

La página "Acerca de" muestra el tag del release, y `v` + la `version` de
`package.json` cuando el build no viene de un tag (ver
[ADR 0017](docs/adr/0017-version-visible-del-sitio.md)). Para que ambos números
signifiquen lo mismo, el orden es:

1. Fusiona el PR de versión (`chore: la versión va de X a Y`, rama
   `version/subir`). Lo abre cada noche el workflow `subir-version.yml`, que
   calcula la versión según los commits desde el último tag (ver
   [ADR 0027](docs/adr/0027-subida-automatica-de-version.md)). Para ver qué
   versión propondría, corre `pnpm next-version` en local y luego descarta el
   cambio en `package.json`. Si dice que falta comparar lo publicado, el
   workflow compila y compara los dos sitios por ti.
2. Etiqueta ese commit con `v` + esa misma versión: `git tag v0.2.0`.
3. Empuja el tag. El workflow de Netlify corre
   `scripts/check_release_version.sh` y **detiene el despliegue** si el tag y
   `package.json` no coinciden.

Puedes adelantar ese chequeo en local antes de etiquetar:

```bash
scripts/check_release_version.sh v0.2.0
```

## Decisiones Técnicas

Este proyecto usa Astro con las siguientes restricciones de seguridad y de marca:

- **No HTML crudo en contenido:** el markdown no se sanitiza, se rechaza. Una historia con etiquetas HTML hace fallar `astro dev` y `astro build` con `Raw HTML is not allowed in ...`. Fallar en vez de limpiar en silencio deja el problema visible para quien edita.
- **Content Collections tipadas:** Todos los posts deben cumplir el esquema definido en `src/lib/content/schema.ts`.
- **Transparencia de versionado:** Todo cambio de contenido o código queda registrado en Git.

Todo el trabajo se alinea con los [principios de marca](https://github.com/mistorias/mistorias-esencia-de-marca) (empatía, transparencia, empoderamiento, claridad), reflejados en [docs/STANDARDS.md](docs/STANDARDS.md).

Para más contexto arquitectónico, ver `CLAUDE.md` y `docs/adr/`.
