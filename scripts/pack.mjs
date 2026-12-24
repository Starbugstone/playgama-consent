// Packs the release file twice and checks that it has the same bytes, holds only what it should, and loads in Node.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), 'playgama-consent-'));
const pack = (to) => {
  const [{ filename, files }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', to], { cwd: root, encoding: 'utf8' }));
  return { filename, files: files.map((f) => f.path), hash: createHash('sha512').update(readFileSync(join(to, filename))).digest('base64') };
};
try {
  const [first, second] = [pack(temporary), pack(root)];
  if (first.hash !== second.hash) throw new Error('Two packs of the same source differ');
  const strange = first.files.filter((f) => !/^(dist\/[\w-]+\.(js|d\.ts)|package\.json|README\.md)$/.test(f));
  if (strange.length) throw new Error(`Not for the release: ${strange}`);
  const { dependencies, scripts, version, exports } = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
  if (dependencies || ['install', 'preinstall', 'postinstall', 'prepare'].some((s) => scripts[s])) throw new Error('A release has no dependencies and runs nothing on install');
  const file = (name, kind) => `./dist/${name}.${kind}`;
  const meant = Object.fromEntries(['index', 'host', 'choice', 'pretend'].map((name) => [name === 'index' ? '.' : `./${name}`, { types: file(name, 'd.ts'), default: file(name, 'js') }]));
  if (JSON.stringify(exports) !== JSON.stringify(meant)) throw new Error('package.json exports something else than it should');
  const missing = Object.values(meant).flatMap((e) => Object.values(e)).filter((f) => !first.files.includes(f.slice(2)));
  if (missing.length) throw new Error(`Not in the release: ${missing}`);
  // as a game would: unpacked, and imported by name
  const installed = join(temporary, 'node_modules', 'playgama-consent');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', ['-xzf', join(temporary, first.filename), '-C', installed, '--strip-components=1']);
  const names = Object.keys(exports).map((path) => join('playgama-consent', path));
  execFileSync(process.execPath, ['--input-type=module', '-e', names.map((name) => `await import('${name}');`).join('')], { cwd: temporary, stdio: 'inherit' });
  const { VERSION } = await import(`${root}dist/version.js`);
  if (VERSION !== version) throw new Error(`src/version.ts says ${VERSION}, package.json ${version}`);
  // neither the game's half nor our own consent window may hold Playgama's address or the IAB's interface, or lead to them
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(`${root}dist/${file}`, 'utf8');
    if (/playgama\.com|__tcfapi/.test(text)) throw new Error(`${file} belongs to the ad host`);
    for (const { fileName } of ts.preProcessFile(text).importedFiles) walk(fileName.replace('./', ''));
  };
  walk('index.js');
  walk('choice.js');
  console.log(`${second.filename}\nsha512-${second.hash}`);
} finally {
  rmSync(temporary, { recursive: true });
}
