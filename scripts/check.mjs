// Zero-dependency sanity checks: every shipped source file must parse, and the
// manifest/package versions must agree (the CI artifact is named from manifest).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const sourceDirs = ['background', 'content', 'shared', 'sidepanel', 'scripts', 'tests'];
const skipDirs = new Set(['node_modules', 'dist', 'store-assets', '.design']);

function collect(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) files.push(...collect(path.join(dir, entry.name)));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      files.push(path.join(dir, entry.name));
    }
  }
  return files;
}

const files = sourceDirs.flatMap((dir) => collect(path.join(root, dir)));
for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (manifest.version !== pkg.version) {
  console.error(`version mismatch: manifest ${manifest.version} vs package ${pkg.version}`);
  process.exit(1);
}

console.log(`checked ${files.length} files; version ${manifest.version}`);
