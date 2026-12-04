import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const privateDir = join(root, '.scramble-private')
const destination = join(privateDir, 'amplify-site')
await mkdir(privateDir, { mode: 0o700, recursive: true })
const stage = await mkdtemp(join(privateDir, 'amplify-build-'))

try {
  await copyFile(new URL('proxy.mjs', import.meta.url), join(stage, 'proxy.mjs'))
  await writeFile(join(stage, 'package.json'), JSON.stringify({ name: 'scramble-proxy', version: '1.0.0', type: 'module', private: true }))
  execFileSync(process.execPath, [
    join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'preview/vite.config.ts',
    '--base', '/snapshot/', '--outDir', join(stage, 'static/snapshot'),
  ], { cwd: root, stdio: 'inherit' })
  execFileSync('npm', ['exec', '--yes', '--package=@aws-amplifygen3/adapter-nodejs@1.0.0', '--',
    'adapter-nodejs', 'build', stage, '--entrypoint', 'proxy.mjs', '--static-dir', 'static',
    '--route', '/api', '--route', '/assets', '--output-dir', 'out',
  ], { cwd: root, stdio: 'inherit' })

  const output = join(stage, 'out')
  const manifestFile = join(output, 'deployment-manifest.json')
  const manifest = JSON.parse(await readFile(manifestFile, 'utf-8'))
  // The adapter's prefix pattern for '/' would also claim the static snapshot.
  const apiRoute = manifest.routes.find(route => route.source === '^/api(?:/.*)?$')
  if (apiRoute?.target?.kind !== 'compute' || manifest.routes.some(route => route.source === '^/$')) {
    throw new Error('Unexpected Amplify adapter manifest')
  }
  manifest.routes.unshift({ ...apiRoute, source: '^/$' })
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  await copyFile(join(root, 'amplify.jsonc'), join(output, 'amplify.jsonc'))
  await rm(destination, { recursive: true, force: true })
  await rename(output, destination)
  console.log('Amplify artifact ready at .scramble-private/amplify-site')
} finally {
  await rm(stage, { recursive: true, force: true })
}
