# ADR 0043: Los secretos de los workflows viven en environments restringidos

## Estado

Aceptado

## Contexto

La llave del App de la política ya vive en un environment que solo admite `main`
([ADR 0042](0042-el-check-de-la-politica-lo-firma-un-app-propio.md)). Ese ADR dejó
pendiente llevar el mismo criterio a las demás credenciales: un secreto del
repositorio llega a cualquier workflow que corra en él, sin importar desde qué
rama, y lo único que lo protege es quién tiene permiso de escritura.

Analogía: un secreto del repositorio es una llave colgada en la entrada. Un
environment es una caja fuerte que solo se abre desde una oficina.

## Decisión

**Una credencial que escribe, publica o gasta vive en un environment restringido, y
no tiene copia a nivel de repositorio.** El job que la usa declara ese environment.

| Secreto | Environment | Desde dónde se lee | Workflows |
| --- | --- | --- | --- |
| `POLICY_APP_PRIVATE_KEY` | `politica` | rama `main` | `evaluar-politica.yml` |
| `CONTENT_BOT_PRIVATE_KEY` | `bot-contenido` | rama `main` | `actualizar-contenido.yml`, `subir-version.yml` (solo el job `subir`) |
| `NETLIFY_AUTH_TOKEN` | `production` | rama `main` y tags `v*` | `deploy-netlify.yml` |

`CLAUDE_CODE_OAUTH_TOKEN` sigue la misma regla. Su environment depende de desde
dónde corra la revisión automática, que se decide en el
[issue #344](https://github.com/mistorias/mistorias-web/issues/344); al resolverse,
se agrega a esta tabla.

Quedan fuera dos:

- `GITHUB_TOKEN`: lo crea GitHub en cada corrida y vence con ella.
- `POLICY_APPROVERS`: no es una credencial, es una lista que se guarda como secreto
  para que salga enmascarada en los registros (ADR 0039).

Los identificadores que no son secretos (`CONTENT_BOT_CLIENT_ID`) siguen como
variables del repositorio.

### Cómo se muda un secreto

El orden evita que un workflow se quede sin llave:

1. Crear el environment, con su restricción y su secreto.
2. Fusionar el cambio que lo declara en el job.
3. Probar una corrida real.
4. Borrar la copia del repositorio y probar otra vez.

El paso 4 es el que protege. Mientras la copia exista, cualquier workflow la sigue
recibiendo. Además tapa los errores: si al environment le falta el secreto, GitHub
usa la copia y la corrida del paso 3 sale bien igual. Por eso se prueba dos veces.

## Consecuencias

- Crear el environment va primero, siempre: si un job nombra uno que no existe,
  GitHub lo crea vacío y sin restricciones, y nada falla.
- GitHub no muestra el valor de un secreto guardado. Mudarlo exige generar una
  credencial nueva y revocar la anterior, salvo que se conserve en otro lado.
- `actualizar-contenido.yml` y `subir-version.yml` ya no corren a mano desde una
  rama que no sea `main`: GitHub rechaza el job.
- Cada corrida que usa un environment aparece en GitHub como un despliegue a él. Es
  ruido visual, sin efecto.
- La configuración de los environments no está en el repositorio, así que ningún
  check la verifica. La lista de lo que debe existir está en
  [fabrica.md](../fabrica.md#lo-que-sostiene-la-fábrica-fuera-del-código).

## Alternativas descartadas

- **Un solo environment para todas las credenciales.** Cada job recibiría acceso a
  llaves que no usa, y `production` necesita admitir tags que las demás no.
- **Seguir con secretos del repositorio.** Deja el permiso de escritura como única
  barrera.
