// Empaqueta el lector en dist/ para Cloudflare Workers.
//
// Baileys esta hecho para Node. Dos piezas no existen en Workers y se cambian
// aqui, sin tocar node_modules:
//   - el paquete `ws`: Workers abre WebSockets con fetch() (src/ws.js).
//   - el WebAssembly de baileys-core se lee del disco y se compila al vuelo;
//     Workers solo acepta modulos ya importados.
// Si una version nueva de Baileys mueve esas piezas, el build falla en vez de
// publicar algo roto.
import { build } from 'esbuild'
import { copyFileSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// `node build.mjs prueba` cambia Baileys por uno falso para las pruebas.
const prueba = process.argv[2] === 'prueba'
const salida = prueba ? 'dist-prueba' : 'dist'
const raiz = dirname(fileURLToPath(import.meta.url))
const core = join(raiz, 'node_modules/baileys-core/dist')
mkdirSync(join(raiz, salida), { recursive: true })
copyFileSync(join(core, 'wasm/simd.wasm'), join(raiz, salida, 'core.wasm'))

const cambiar = (texto, antes, despues) => {
  if (texto.split(antes).length !== 2) throw new Error(`baileys-core cambio: no encuentro "${antes}"`)
  return texto.replace(antes, () => despues)
}

const paraWorkers = {
  name: 'para-workers',
  setup(b) {
    if (prueba) b.onResolve({ filter: /^baileys$/ }, () => ({ path: join(raiz, 'test/baileys-falso.js') }))
    b.onResolve({ filter: /^ws$/ }, () => ({ path: join(raiz, 'src/ws.js') }))
    b.onResolve({ filter: /core\.wasm$/ }, () => ({ path: './core.wasm', external: true }))
    b.onResolve({ filter: /^(jimp|sharp|audio-decode|link-preview-js|better-sqlite3|undici)$/ }, a => ({ path: a.path, namespace: 'ausente' }))
    b.onLoad({ filter: /.*/, namespace: 'ausente' }, a => ({ contents: `throw new Error('${a.path} no se incluye en el lector')` }))
    b.onLoad({ filter: /baileys-core[\\/]dist[\\/]index\.(js|cjs)$/ }, a => {
      let s = readFileSync(a.path, 'utf8')
      s = cambiar(s, 'function initializeWasm(resolveWasm2) {', 'function initializeWasm(resolveWasm2) {\n  initSync({ module: moduloWasm });\n  return true;')
      return { contents: `import moduloWasm from './core.wasm';\n${s}`, loader: 'js', resolveDir: core }
    })
  },
}

const r = await build({
  entryPoints: [join(raiz, prueba ? 'test/worker-prueba.js' : 'src/index.js')],
  outfile: join(raiz, salida, 'index.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'es2022',
  minify: true,
  keepNames: true,
  external: ['cloudflare:*', 'node:*'],
  plugins: [paraWorkers],
  define: { 'import.meta.url': '"file:///lector/index.js"' },
  banner: { js: "import { createRequire as __cr } from 'node:module';const require=__cr('file:///lector/index.js');" },
  logLevel: 'warning',
})
if (r.errors.length) process.exit(1)
console.log(`${salida}/index.js ${(statSync(join(raiz, salida, 'index.js')).size / 1024).toFixed(0)} KB`)
