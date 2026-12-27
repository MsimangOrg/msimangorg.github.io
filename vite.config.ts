import { createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const DATABASE = 'zgjfsfwsbncyzbtezpmx.supabase.co';

/** Puts the picture reader and its language file on our own site, so reading a screenshot asks nobody for anything. */
function pictureReader(): Plugin {
  const folder = (name: string, from = import.meta.url) => dirname(createRequire(from).resolve(`${name}/package.json`));
  const reader = folder('tesseract.js');
  const files: Record<string, string> = {
    'worker.min.js': join(reader, 'dist/worker.min.js'),
    'eng.traineddata.gz': join(folder('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'),
    'LICENSE.md': join(reader, 'LICENSE.md'),
  };
  // One for each kind of processor. A phone fetches only its own.
  for (const kind of ['relaxedsimd-lstm', 'simd-lstm', 'lstm']) {
    files[`tesseract-core-${kind}.wasm.js`] = join(folder('tesseract.js-core', join(reader, 'package.json')), `tesseract-core-${kind}.wasm.js`);
  }
  return {
    name: 'picture-reader',
    configureServer(server) {
      server.middlewares.use('/ocr/', (req, res, next) => {
        const file = files[(req.url ?? '').split('?')[0].replace(/^\//, '')];
        if (!file) return next();
        res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, path] of Object.entries(files)) this.emitFile({ type: 'asset', fileName: `ocr/${name}`, source: readFileSync(path) });
    },
  };
}

/** Tells the browser to talk to the family's database and nothing else. */
function onlyOurDatabase(): Plugin {
  const policy = [
    "default-src 'self'",
    // Only our own files run. The picture reader is one of them, and it is compiled code.
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' https://${DATABASE} wss://${DATABASE}`,
    // Both readers start from inside the page, so that these rules count for them too.
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'only-our-database',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  // Relative paths, so the app works from any folder on GitHub Pages.
  base: './',
  plugins: [react(), pictureReader(), onlyOurDatabase()],
  // Nothing is tucked inside the CSS, because the policy above only allows real files.
  build: { target: 'es2022', chunkSizeWarningLimit: 900, assetsInlineLimit: 0, license: { fileName: 'licenses.md' } },
  test: { include: ['tests/**/*.test.ts'] },
});
