const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const cache = path.join(root, '.telegram-client')
const client = path.join(root, 'node_modules/.prisma/client')
const schema = path.join(root, 'prisma/schema.prisma')
const migrations = path.join(root, 'prisma/migrations')

function prepare() {
  const cli = path.join(path.dirname(require.resolve('prisma/package.json')), require('prisma/package.json').bin.prisma)
  execFileSync(process.execPath, [cli, 'generate'], {
    cwd: root, stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: 'postgresql://x:x@localhost:5432/build' },
  })
  fs.cpSync(client, cache, { recursive: true })
  fs.copyFileSync(schema, path.join(cache, 'source.prisma'))
  fs.writeFileSync(path.join(cache, 'version.txt'), require('@prisma/client/package.json').version)
}

function current(names, rows) {
  const done = new Set(rows.filter(r => r.finished_at && !r.rolled_back_at).map(r => r.migration_name))
  return names.length > 0 && names.every(n => done.has(n)) &&
    !rows.some(r => !r.finished_at && !r.rolled_back_at)
}

async function verify() {
  const names = fs.readdirSync(migrations, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
  const db = new (require('pg').Client)({
    connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3500, query_timeout: 3500,
  })
  await db.connect()
  try {
    const { rows } = await db.query('SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"')
    if (!current(names, rows)) throw Error('Migraciones pendientes')
    if (typeof require('@prisma/client').PrismaClient !== 'function') throw Error('Cliente incompleto')
  } finally {
    await db.end()
  }
}

function ready() {
  if (process.env.RENDER_SERVICE_NAME !== 'milo-telegram-bot' || !process.env.DATABASE_URL) return false
  try {
    if (fs.readFileSync(path.join(cache, 'version.txt'), 'utf8') !== require('@prisma/client/package.json').version ||
        !fs.readFileSync(schema).equals(fs.readFileSync(path.join(cache, 'source.prisma')))) return false
    fs.cpSync(cache, client, { recursive: true })
    // Aislar el require de Prisma para que un cliente incompleto no quede en memoria.
    execFileSync(process.execPath, [__filename], { timeout: 9000, stdio: 'ignore' })
    console.log('TELEGRAM_PRISMA_READY: cliente preparado y migraciones aplicadas')
    return true
  } catch {
    console.warn('TELEGRAM_PRISMA_FALLBACK: verificar con Prisma CLI')
    return false
  }
}

if (require.main === module) verify().catch(() => { process.exitCode = 1 })
module.exports = { prepare, ready, current }
