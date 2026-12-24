// Compiles src to dist, with file extensions on the imports so that plain Node and browsers can load it too.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
rmSync(`${root}dist`, { recursive: true, force: true });
execFileSync(process.execPath, [`${root}node_modules/typescript/bin/tsc`, '-p', `${root}tsconfig.build.json`], { stdio: 'inherit' });
for (const file of readdirSync(`${root}dist`)) {
  const path = `${root}dist/${file}`;
  writeFileSync(path, readFileSync(path, 'utf8').replace(/(from '|import ')(\.\/[\w-]+)'/g, "$1$2.js'"));
}
