// Render conserva el artefacto del proyecto aunque reconstruya node_modules.
// No abrir conexiones ni aplicar migraciones durante npm install.
if (process.env.RENDER_SERVICE_NAME === 'milo-telegram-bot') {
  try {
    require('../src/telegramBootstrap').prepare()
  } catch {
    console.warn('TELEGRAM_BUILD_FALLBACK: se generará Prisma durante el arranque')
  }
}
