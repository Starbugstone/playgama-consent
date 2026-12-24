// Packs the release file twice and checks that it has the same bytes, holds only what it should, and loads in Node.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const { dependencies, scripts, version } = JSON.parse(readFileSync(`${root}package.json`, 'utf8'));
  if (dependencies || ['install', 'preinstall', 'postinstall', 'prepare'].some((s) => scripts[s])) throw new Error('A release has no dependencies and runs nothing on install');
  for (const entry of ['index', 'host', 'choice', 'pretend']) await import(`${root}dist/${entry}.js`);
  const { VERSION } = await import(`${root}dist/version.js`);
  if (VERSION !== version) throw new Error(`src/version.ts says ${VERSION}, package.json ${version}`);
  // neither the game's half nor our own consent window may hold Playgama's address or the IAB's interface, or lead to them
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(`${root}dist/${file}`, 'utf8');
    if (/playgama\.com|__tcfapi/.test(text)) throw new Error(`${file} belongs to the ad host`);
    for (const [, next] of text.matchAll(/from '\.\/([\w-]+\.js)'/g)) walk(next);
  };
  walk('index.js');
  walk('choice.js');
  console.log(`${second.filename}\nsha512-${second.hash}`);
} finally {
  rmSync(temporary, { recursive: true });
}
