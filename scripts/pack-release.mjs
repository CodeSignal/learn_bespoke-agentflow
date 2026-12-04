#!/usr/bin/env node
/**
 * Builds release.tar.gz: what a session downloads and starts. Run `npm run build` first.
 *
 * The tarball keeps the repository's layout so the server finds the web app
 * where it expects it, but holds only what runs:
 *
 *   package.json                     start:prod and report scripts
 *   apps/server/dist/index.cjs       the server, bundled with its dependencies
 *   apps/server/dist/report.cjs      the report for the grader, bundled
 *   apps/web/dist/                   the built editor
 *
 * No node_modules and no .config/: the models (.config/config.json) and the
 * optional starting workflow come from the session, never from the release,
 * so unpacking it cannot overwrite them.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'release');
const TARBALL = path.join(ROOT, 'release.tar.gz');
const WEB_DIST = path.join(ROOT, 'apps', 'web', 'dist');

// Files of the design-system submodule that the editor never loads.
const DESIGN_SYSTEM_EXTRAS = new Set([
  '.git',
  '.github',
  'tests',
  'test.html',
  'test-server.js',
  'playwright.config.mjs',
  'agents.md',
  'llms.txt',
  'package-lock.json'
]);

function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

if (!fs.existsSync(path.join(WEB_DIST, 'index.html'))) {
  console.error('apps/web/dist is missing: run `npm run build` first.');
  process.exit(1);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(TARBALL, { force: true });

// The server sources are ES modules that use import.meta.dirname; a CommonJS
// bundle has __dirname instead, and the bundles sit where the compiled files
// did (apps/server/dist), so paths resolved from them stay correct.
const shared = {
  absWorkingDir: ROOT,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  minify: true,
  keepNames: true,
  // Vite is only imported for development, never when NODE_ENV=production.
  external: ['vite'],
  define: { 'import.meta.dirname': '__dirname', 'import.meta.url': '__agentflowImportMetaUrl' },
  banner: { js: 'const __agentflowImportMetaUrl = require("node:url").pathToFileURL(__filename).href;' },
  logLevel: 'warning'
};

await esbuild.build({
  ...shared,
  entryPoints: ['apps/server/src/index.ts'],
  outfile: 'release/apps/server/dist/index.cjs'
});
await esbuild.build({
  ...shared,
  entryPoints: ['apps/server/src/report/cli.ts'],
  outfile: 'release/apps/server/dist/report.cjs'
});

fs.cpSync(WEB_DIST, path.join(OUT, 'apps', 'web', 'dist'), {
  recursive: true,
  dereference: true,
  filter: (source) => {
    const relative = path.relative(path.join(WEB_DIST, 'design-system'), source);
    if (relative.startsWith('..') || path.isAbsolute(relative)) return true;
    return !relative.split(path.sep).some((part) => DESIGN_SYSTEM_EXTRAS.has(part));
  }
});

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
fs.writeFileSync(
  path.join(OUT, 'package.json'),
  `${JSON.stringify(
    {
      name: 'agentflow-release',
      version,
      private: true,
      description: 'AgentFlow, bundled to run without node_modules',
      scripts: {
        'start:prod': 'NODE_ENV=production node apps/server/dist/index.cjs',
        report: 'node apps/server/dist/report.cjs'
      },
      engines: { node: '>=20.19' }
    },
    null,
    2
  )}\n`
);

execFileSync('tar', ['-czf', TARBALL, '-C', OUT, '.'], { stdio: 'inherit' });

for (const file of ['apps/server/dist/index.cjs', 'apps/server/dist/report.cjs']) {
  console.log(`${file}: ${formatSize(fs.statSync(path.join(OUT, file)).size)}`);
}
console.log(`release.tar.gz: ${formatSize(fs.statSync(TARBALL).size)}`);
