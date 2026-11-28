# ADR 0038: La CSP es una sola y el HTML construido cumple lo que promete

## Estado

Aceptado

## Contexto

La CSP vive en dos sitios que nada obligaba a mantener iguales: el `<meta>` de
`BaseLayout.astro` (única barrera en GitHub Pages, que no permite cabeceras) y
`public/_headers` (producción en Netlify). Si se cambia una y no la otra, el
build pasa y los dos entornos se comportan distinto en silencio (ADR 0004,
ADR 0005 §7).

Además, el build no falla si una página trae un `<script>` o carga algo de otro
origen: el navegador lo bloquea en silencio y la página se ve rota solo allí.
Es parte del conjunto de seguridad descrito en el [diagrama del flujo](../fabrica.svg);
la auditoría de los workflows es el ADR 0037.

## Decisión

### 1. Una prueba exige que la CSP sea la misma

`tests/csp-parity.spec.ts` exige que la cabecera de `public/_headers` tenga las
mismas directivas que el `<meta>` más `frame-ancestors 'none'` (un `<meta>` no
puede expresarla), que esa directiva aparezca una sola vez, y que las demás
cabeceras de seguridad sigan presentes (`nosniff`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy`, HSTS y COOP).

### 2. Se revisa el HTML de `dist/` en los dos destinos

`pnpm check-dist` (`scripts/check-dist.ts`, sobre `src/lib/security/dist-scan.ts`)
recorre `dist/` y falla ante:

- una etiqueta `<script>`;
- un manejador de evento (`onclick=`);
- una URL `javascript:`;
- un recurso que la CSP bloquearía por venir de otro origen (`img`, `source`,
  `video`, `audio`, `iframe`, `embed`, `object`, `form action` y `link` que cargue
  algo); los enlaces `<a>` y `rel=canonical` externos no cargan nada y pasan;
- un `target="_blank"` sin `noopener noreferrer`.

El job `revisar-dist` de `ci.yml` lo corre sobre `development` y `netlify`,
porque cada destino cambia la base de los enlaces y un error puede aparecer en
uno solo (issue #29). En `netlify` corre además `scripts/check_build_base.sh`.

Los identificadores de regla y los mensajes de estos scripts están en inglés,
como el resto de las validaciones del build (docs/IDIOMA.md).

## Consecuencias

- Agregar un script al sitio exige relajar `script-src` en el layout **y** en
  `_headers`; esta revisión fallará hasta que se decida de forma consciente.
- El escaneo mira HTML ya construido, no el código fuente: lo que genera un
  componente con `set:html` también se revisa.

## Alternativas descartadas

- **Generar `_headers` desde el layout.** Se resuelve con una prueba, sin
  agregar un paso de build ni una fuente de verdad nueva.
- **Un analizador de HTML completo.** Las reglas son de patrón y las cubre una
  expresión regular por etiqueta; un analizador agrega una dependencia sin
  agregar cobertura.
