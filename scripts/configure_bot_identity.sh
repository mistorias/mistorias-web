#!/usr/bin/env bash
#
# Deja a git firmando los commits como el App del bot (por ejemplo
# `mistorias-contenido-bot[bot]`) y no como `github-actions[bot]`.
#
# Importa porque politica-semver (ADR 0039) solo trata como del bot a los
# commits cuyo autor es el login del App: con `github-actions[bot]` los
# contaba como ajenos y pedía a una persona incluso en un cambio patch.
#
# GitHub atribuye el commit al App por el correo, que lleva el id numérico del
# usuario bot: `<id>+<slug>[bot]@users.noreply.github.com`. Ese id se pregunta a
# la API; no se escribe a mano para que sirva con cualquier App.
#
# Uso: scripts/configure_bot_identity.sh <slug-del-app>
# Requiere $GH_TOKEN. Debe correr dentro del checkout.

set -euo pipefail

slug="${1:?Falta el slug del App}"
login="${slug}[bot]"

id="$(gh api "users/${slug}%5Bbot%5D" --jq .id)"

git config user.name "$login"
git config user.email "${id}+${login}@users.noreply.github.com"
