import { build } from 'esbuild'
import { mkdir, copyFile } from 'node:fs/promises'

await mkdir('static/dist', { recursive: true })
await copyFile('node_modules/bootstrap/dist/css/bootstrap-reboot.min.css', 'static/dist/reboot.css')
await build({entryPoints:['frontend/app.js'], outdir:'static/dist', format:'esm',
  bundle:true, splitting:true, minify:true, target:'es2022', logLevel:'info'})
