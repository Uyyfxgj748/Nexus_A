#!/data/data/com.termux/files/usr/bin/bash
# ─────────────────────────────────────────────
#  Nexus Bot — arranque en Termux
#  Uso:  bash termux/start.sh
#  Primera vez: corre en primer plano para vincular con el código de WhatsApp.
#  Después: queda en segundo plano con pm2 (o con un bucle simple si no hay pm2).
# ─────────────────────────────────────────────
cd "$(dirname "$0")/.." || exit 1
mkdir -p logs

# Evita que Android duerma el proceso con la pantalla apagada
termux-wake-lock 2>/dev/null || true

if [ ! -f auth_info/creds.json ]; then
  echo "🔑 Primera vez: vincula el bot con el código que aparece abajo."
  echo "   Cuando diga que conectó, corta con Ctrl+C y vuelve a correr: bash termux/start.sh"
  exec node index.js
fi

if command -v pm2 >/dev/null 2>&1; then
  pm2 start ecosystem.config.js 2>/dev/null || pm2 restart nexus-bot
  pm2 save >/dev/null 2>&1 || true
  echo "✅ Bot corriendo con pm2.  Logs: pm2 logs nexus-bot   ·   Parar: pm2 stop nexus-bot"
  pm2 logs nexus-bot
else
  echo "ℹ️  Sin pm2: bucle simple (Ctrl+C para parar)."
  while true; do
    node index.js
    echo "⚠️  El bot se cerró. Reiniciando en 5s..."
    sleep 5
  done
fi
