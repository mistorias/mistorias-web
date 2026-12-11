#!/usr/bin/env bash
#
# Commitea el avance del contenido en la rama del bot y abre el PR, o lo
# actualiza si ya hay uno abierto. Lo llama
# .github/workflows/actualizar-contenido.yml con GH_TOKEN ya definido.
#
# La rama es del bot: se rehace desde la base en cada corrida, así siempre
# refleja el último contenido y no acumula commits viejos (por eso el push es
# --force). No fusiona: le activa el auto-merge, y GitHub lo fusiona cuando pasan
# los checks requeridos, politica-semver incluido (ADR 0040). Nunca etiqueta: la
# producción sale de un tag que decide una persona.
#
# Uso: scripts/open_content_pr.sh <commit-nuevo> <archivo-con-el-cuerpo> <rama-base>
# La identidad de git la deja scripts/configure_bot_identity.sh antes de llamarlo.
# Requiere $BRANCH (rama del bot) y, opcionalmente, $CONTENT_PATH.

set -euo pipefail

next="${1:?Falta el commit nuevo}"
body_file="${2:?Falta el archivo con el cuerpo del PR}"
base="${3:?Falta la rama base}"
branch="${BRANCH:?Falta BRANCH}"
content_path="${CONTENT_PATH:-content/mistorias-contenido}"

title="chore(contenido): el sitio incluye el contenido de \`${next:0:7}\`"

git checkout -B "$branch"
git add "$content_path" data/story-order.json
git commit -m "$title"
git push --force origin "$branch"

if gh pr view "$branch" --json state --jq '.state' 2>/dev/null | grep -qx OPEN; then
    gh pr edit "$branch" --title "$title" --body-file "$body_file"
else
    gh pr create --head "$branch" --base "$base" \
        --title "$title" --body-file "$body_file"
fi

# Activar no es fusionar: GitHub espera a la CI y a politica-semver, que solo deja
# pasar sola una subida patch sin rutas protegidas (ADR 0039 y ADR 0040).
gh pr merge "$branch" --auto --squash
