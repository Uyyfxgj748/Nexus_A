#!/data/data/com.termux/files/usr/bin/bash
# ─────────────────────────────────────────────
#  Instala sharp en modo WebAssembly (sin compilar nada).
#  Se llama solo desde setup.sh; córrelo a mano si después de un
#  'npm install' sharp deja de cargar:   bash termux/fix-sharp.sh
# ─────────────────────────────────────────────
cd "$(dirname "$0")/.." || exit 1

if node -e "require('sharp')" >/dev/null 2>&1; then
  echo "✅ sharp ya carga, no hace falta tocar nada."
  exit 0
fi

V="$(node -p "require('sharp/package.json').version" 2>/dev/null)"
if [ -z "$V" ]; then
  echo "❌ sharp no está instalado. Corre primero: npm install"
  exit 1
fi

echo "🔧 sharp $V no tiene binario para Android. Instalando la versión WebAssembly..."
npm install --no-save --no-audit --no-fund @emnapi/runtime || { echo "❌ No se pudo instalar @emnapi/runtime"; exit 1; }

TMP="$(mktemp -d)"
( cd "$TMP" && npm pack "@img/sharp-wasm32@$V" --silent >/dev/null ) || { echo "❌ No pude bajar @img/sharp-wasm32@$V"; rm -rf "$TMP"; exit 1; }

DEST="node_modules/@img/sharp-wasm32"
rm -rf "$DEST" && mkdir -p "$DEST"
tar -xzf "$TMP"/img-sharp-wasm32-*.tgz -C "$DEST" --strip-components=1 || { echo "❌ No pude extraer el paquete"; rm -rf "$TMP"; exit 1; }
rm -rf "$TMP"

if node -e "require('sharp')" 2>$HOME/.sharp_err.txt; then
  echo "✅ sharp (WebAssembly) cargó bien."
else
  echo "❌ sharp sigue sin cargar. Error:"
  head -15 $HOME/.sharp_err.txt
  exit 1
fi
