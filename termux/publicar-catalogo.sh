#!/data/data/com.termux/files/usr/bin/bash
# ─────────────────────────────────────────────────────────────
#  Genera el catálogo de comandos (carpeta web/) y lo publica en GitHub Pages.
#  Uso:  bash termux/publicar-catalogo.sh
#
#  Antes de la PRIMERA vez:
#   1) Crea en github.com un repo PÚBLICO y vacío (por defecto "nexus-web").
#   2) Crea un token classic (Settings → Developer settings → Personal access
#      tokens) con permiso "repo". El script te lo pide y lo puedes guardar
#      en el cel para no volver a pegarlo.
#  Cada vez que cambies comandos: vuelve a correr este script.
# ─────────────────────────────────────────────────────────────
set -u
cd "$(dirname "$0")/.." || exit 1

TOKEN_FILE="$HOME/.nexus_gh_token"

GH_USER_DEF="Uyyfxgj748"
read -r -p "Usuario de GitHub [$GH_USER_DEF]: " GH_USER
GH_USER="${GH_USER:-$GH_USER_DEF}"
read -r -p "Nombre del repo público [nexus-web]: " REPO
REPO="${REPO:-nexus-web}"
URL="https://$(echo "$GH_USER" | tr 'A-Z' 'a-z').github.io/$REPO/"

# ── Token ──────────────────────────────────────────────────
GUARDADO=0
if [ -s "$TOKEN_FILE" ]; then
  TOKEN="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  GUARDADO=1
  echo "🔑 Usando el token guardado en este cel."
else
  read -rs -p "🔑 Pega tu token de GitHub y Enter (no se ve al pegar): " TOKEN
  echo ""
  TOKEN="$(printf '%s' "$TOKEN" | tr -d '[:space:]')"   # quita espacios/saltos de línea que a veces trae el pegado
fi
if [ -z "$TOKEN" ]; then
  echo "❌ No llegó ningún token. Copia el token otra vez y pégalo (mantén presionado → Paste)."
  exit 1
fi
echo "   (token de ${#TOKEN} caracteres)"

CODIGO="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $TOKEN" https://api.github.com/user)"
if [ "$CODIGO" != "200" ]; then
  echo "❌ GitHub rechazó el token (código $CODIGO). Está incompleto, expiró o es incorrecto."
  [ "$GUARDADO" = "1" ] && rm -f "$TOKEN_FILE" && echo "   Borré el token guardado; vuelve a correr el script y pega uno nuevo."
  exit 1
fi

# ── Generar catálogo ───────────────────────────────────────
echo ""
echo "🛠  Generando catálogo para $URL"
node scripts/generar_catalogo.js "$URL" || { echo "❌ Falló la generación del catálogo."; exit 1; }

# ── Subir a GitHub ─────────────────────────────────────────
echo ""
echo "⬆️  Subiendo a GitHub..."
cd web || exit 1
[ -d .git ] || git init -q
git checkout -q -B main
git config user.name  >/dev/null 2>&1 || git config user.name  "Nexus Bot"
git config user.email >/dev/null 2>&1 || git config user.email "nexus-bot@users.noreply.github.com"
git config --unset credential.helper 2>/dev/null
git add -A
git commit -q -m "Catálogo $(date '+%F %H:%M')" || echo "  (sin cambios nuevos que guardar)"
git remote remove origin 2>/dev/null
git remote add origin "https://github.com/$GH_USER/$REPO.git"   # sin token: no queda guardado en el repo

SALIDA="$(git -c credential.helper= push --force "https://$GH_USER:$TOKEN@github.com/$GH_USER/$REPO.git" main 2>&1)"
ESTADO=$?
echo "$SALIDA" | sed "s/$TOKEN/***/g"
cd ..
if [ "$ESTADO" -ne 0 ]; then
  echo ""
  echo "❌ No se pudo subir. Revisa que el repo '$REPO' exista en tu cuenta, sea público y esté vacío (o que el token tenga permiso 'repo')."
  exit 1
fi

# Ofrecer guardar el token (solo en este cel, con permisos privados)
if [ "$GUARDADO" = "0" ]; then
  read -r -p "¿Guardar el token en este cel para no pedirlo la próxima vez? [s/N]: " R
  case "$R" in
    s|S|si|SI|Si) printf '%s' "$TOKEN" > "$TOKEN_FILE"; chmod 600 "$TOKEN_FILE"; echo "  ✔ Guardado en $TOKEN_FILE" ;;
  esac
fi

# Guardar la URL para que el bot la use en el #menu
touch .env
if grep -q '^CATALOGO_URL=' .env; then
  sed -i "s|^CATALOGO_URL=.*|CATALOGO_URL=$URL|" .env
else
  echo "CATALOGO_URL=$URL" >> .env
fi

echo ""
echo "✅ Subido. Falta solo la primera vez:"
echo "   En github.com/$GH_USER/$REPO → Settings → Pages → Source: 'Deploy from a branch'"
echo "   → Branch: main / (root) → Save.  Espera 1-2 minutos y abre:"
echo "   $URL"
echo ""
echo "Cuando la página abra bien, reinicia el bot para que use la tarjeta:"
echo "   pm2 restart nexus-bot"
