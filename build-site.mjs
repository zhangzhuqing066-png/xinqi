import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const files = [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/admin', 'admin.html', 'text/html; charset=utf-8'],
  ['/admin/workspace.css', 'admin.css', 'text/css; charset=utf-8'],
  ['/admin/workspace.js', 'admin.js', 'text/javascript; charset=utf-8'],
  ['/assets/companions.webp', 'assets/companions.webp', 'image/webp'],
  ['/assets/evening.webp', 'assets/evening.webp', 'image/webp'],
];

const assets = Object.fromEntries(await Promise.all(files.map(async ([route, file, type]) => {
  const base64 = type.startsWith('image/');
  const data = await readFile(new URL(file, import.meta.url), base64 ? 'base64' : 'utf8');
  return [route, { data, type, base64 }];
})));

await build({
  entryPoints: ['site-worker.mjs'],
  outfile: 'dist/server/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  plugins: [{
    name: 'xinqi-assets',
    setup(workerBuild) {
      workerBuild.onResolve({ filter: /^xinqi:assets$/ }, () => ({ path: 'assets', namespace: 'xinqi' }));
      workerBuild.onLoad({ filter: /^assets$/, namespace: 'xinqi' }, () => ({
        contents: JSON.stringify(assets), loader: 'json',
      }));
    },
  }],
});

if (existsSync('.openai/hosting.json')) {
  await mkdir('dist/.openai', { recursive: true });
  await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
}
