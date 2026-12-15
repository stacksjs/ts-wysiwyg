import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dts } from 'bun-plugin-dtsx'

async function compactCssDir(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await compactCssDir(full)
    }
    else if (entry.name.endsWith('.css')) {
      const raw = await readFile(full, 'utf8')
      const compact = raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s*\n\s*/g, '')
        .replace(/\s*\{\s*/g, '{')
        .replace(/\s*\}\s*/g, '}')
        .replace(/,\s+/g, ',')
        .replace(/;\s+/g, ';')
        .replace(/;\}/g, '}')
        .replace(/\s{2,}/g, ' ')
      await writeFile(full, compact)
    }
  }
}

async function build(): Promise<void> {
  await rm('dist', { recursive: true, force: true })

  // Build all distinct entrypoints together with code-splitting and
  // minification so shared editor modules emit once rather than duplicating
  // across root, `./stx`, `./article`, and `./markdown` imports (#1896).
  const esm = await Bun.build({
    entrypoints: ['src/index.ts', 'src/wysiwyg/index.ts', 'src/wysiwyg/extensions/index.ts', 'src/medium/index.ts', 'src/stx/index.ts', 'src/article/index.ts', 'src/markdown.ts'],
    target: 'browser',
    outdir: './dist',
    splitting: true,
    minify: true,
    plugins: [dts()],
  })
  if (!esm.success) {
    console.error(esm.logs)
    process.exit(1)
  }

  // Build minified browser global bundle
  const umd = await Bun.build({
    entrypoints: ['src/browser.ts'],
    target: 'browser',
    outdir: './dist',
    naming: 'medium-editor.umd.js',
    minify: true,
  })
  if (!umd.success) {
    console.error(umd.logs)
    process.exit(1)
  }

  // Copy and compact public stylesheets (skipping internal `_*.css` partials) so `ts-wysiwyg/css/*` stays lean.
  await cp('src/css', 'dist/css', {
    recursive: true,
    filter: (src) => {
      const name = src.split('/').pop() || ''
      return !name.startsWith('_') && name !== 'components' && name !== 'util' && name !== 'animations' && name !== 'medium-editor-compiled.css'
    },
  })
  await compactCssDir('dist/css')
}

build()
