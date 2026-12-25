// Bundles src/ into the standalone index.html. `--check` verifies it is current.
import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'

const { outputFiles } = await build({
  entryPoints: ['src/app.ts'], bundle: true, write: false, format: 'iife', target: 'es2022',
  charset: 'utf8', minifyWhitespace: true, minifySyntax: true,
})
const app = outputFiles[0].text.replaceAll('</script', '<\\/script')
const html = (await readFile('src/index.html', 'utf8')).replace('/*APP*/', () => app)
if (process.argv.includes('--check')) {
  if ((await readFile('index.html', 'utf8')) !== html) {
    console.error('index.html is out of date. Run npm run build.')
    process.exit(1)
  }
} else await writeFile('index.html', html)
