# ADR 0042: El check de la política lo firma un App propio

## Estado

Aceptado

## Contexto

El check requerido `politica-semver` (ADR 0039) lo producía un job de GitHub
Actions, y el ruleset de `main` lo exige por nombre y por app: GitHub Actions.
Revisando cómo hacer que la política esperara a las comparaciones del ADR 0041
aparecieron tres huecos, los tres anteriores a ese ADR:

1. **Cualquier PR puede producir un check con ese nombre.** Un PR desde una rama
   del mismo repositorio ejecuta sus propios workflows con `pull_request`. Si agrega
   un job llamado `politica-semver` que termina en verde, GitHub lo cuenta como el
   check requerido: viene de la misma app. Lo mismo vale para cualquier otro check
   requerido. Quien tiene escritura, incluido el bot, puede falsificarlos.
2. **`pull_request_review` ejecuta el workflow del PR.** Con ese evento GitHub no
   usa el workflow de la rama base sino el del merge commit del PR, así que un PR
   podía reescribir la política y dejarse pasar con solo recibir una reseña.
3. **Un job omitido cuenta como aprobado.** Si un job llamado `politica-semver`
   queda "skipped" en algún evento, GitHub crea un check con ese estado, y en un
   check requerido "skipped" cuenta como éxito.

Analogía: el sello de aprobado lo fabricaba la misma imprenta que cualquiera
podía usar. Hace falta un notario cuya llave no salga de la oficina.

Se evaluó CODEOWNERS con revisión obligatoria de dueños sobre `.github/**`: GitHub
la aplica y nadie la falsifica desde un workflow. Pero quien abre un PR no puede
aprobarlo, y Mistorias tiene una sola persona que aprueba: sus propios PRs quedarían
bloqueados sin una excepción (*bypass*) en el ruleset, que no se quiere.

## Decisión

1. **Un GitHub App propio de la política**, distinto del bot de contenido, publica el
   check `politica-semver` y abre los issues de alerta. Permisos: Checks y Issues de
   escritura; Pull requests, Contents y Actions de lectura.
2. **Su llave vive en el environment `politica`**, que solo admite la rama `main`.
   `pull_request_target` y `workflow_run` corren con `main` como referencia, así
   que pueden usarla; un workflow que corre desde la rama de un PR no.
3. **El ruleset exige `politica-semver` de ese App** (su `integration_id`), no de
   GitHub Actions. Un job falso de un PR ya no cuenta. Y como falsificar cualquier
   otro check exige editar `.github/`, que es ruta protegida, el check del App pide
   entonces la aprobación de una persona.
4. **La política corre desde `evaluar-politica.yml`**, con `pull_request_target` y
   con `workflow_run` de "Verificación" y de "Reseña registrada". Los dos eventos
   ejecutan el workflow de la rama base. "Reseña registrada" es un workflow sin
   permisos ni secretos que solo existe para que una reseña dispare la evaluación;
   si un PR lo modifica, lo único que logra es otra evaluación.
5. **`politica-semver.yml` queda solo como workflow reutilizable** (retirado después:
   ver "mistorias-contenido" en Consecuencias) para
   mistorias-contenido, sin eventos propios, para que en web no haya un job
   `politica-semver` que pueda quedar omitido.

El job de la política lee con el token de Actions (solo lectura) y escribe con el
del App. Desaparece el job `reintentar`: el check más reciente con ese nombre
reemplaza al anterior.

## Consecuencias

- **Configuración antes de fusionar**: crear el App, instalarlo en mistorias-web,
  crear el environment `politica` restringido a `main` con el secreto
  `POLICY_APP_PRIVATE_KEY` y la variable `POLICY_APP_CLIENT_ID`, y crear la etiqueta
  `alerta-seguridad`. **Justo después de fusionar**: cambiar en el ruleset la fuente
  de `politica-semver` de GitHub Actions al App. Entre la fusión y ese cambio, los
  PRs nuevos quedan esperando un check que no llega: bloquea, no deja pasar.
- Sin el App configurado, el paso que saca su token falla y no se publica ningún
  check: el PR queda bloqueado, nunca aprobado por omisión.
- Cada evaluación aparece en el PR como un despliegue al environment `politica`.
  Es ruido visual, sin efecto.
- **Sigue abierto, aparte:** un workflow que corre desde la rama de un PR recibe los
  secretos del repositorio. La fusión queda protegida, pero un bot comprometido
  podría leer un secreto. Se cierra moviendo los secretos delicados a environments
  restringidos a `main`, en un cambio aparte.
- **mistorias-contenido adoptó el mismo esquema**
  ([mistorias-contenido#99](https://github.com/mistorias/mistorias-contenido/pull/99)):
  su propio `evaluar-politica.yml` baja el script de este repositorio fijado por SHA
  y le pasa sus rutas (ADR 0039, §1). Nadie más usaba el workflow reutilizable, así
  que se eliminó. Un cambio en la política llega allá cuando se sube ese SHA, a mano:
  Dependabot no lo mueve.

## Alternativas descartadas

- **CODEOWNERS con revisión obligatoria de dueños.** Exige una segunda persona o un
  bypass en el ruleset.
- **Seguir con el check de GitHub Actions.** Lo puede falsificar cualquier PR con
  un job del mismo nombre.
- **Que la política siga escuchando `pull_request_review`.** Ejecuta el workflow del
  PR, que el PR controla.
