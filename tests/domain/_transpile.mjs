/**
 * Load shipping .ts modules in plain node: transpile a file and every relative import it pulls in
 * (with the repo's own typescript) into a temp dir of .mjs files, then import the entry.
 * Shared by the domain tests that run shipping Functions code against fakes.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ts = (await import('typescript')).default;

function transpileGraph(entry, outDir, seen = new Set()) {
  if (seen.has(entry)) return;
  seen.add(entry);
  let source = readFileSync(entry, 'utf8');
  source = source.replace(/from '(\.{1,2}\/[^']+)'/g, (_, spec) => {
    const target = resolve(dirname(entry), spec.endsWith('.ts') ? spec : `${spec}.ts`);
    transpileGraph(target, outDir, seen);
    return `from '${spec.replace(/\.ts$/, '')}.mjs'`;
  });
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }, fileName: entry });
  const out = join(outDir, relative(ROOT, entry)).replace(/\.ts$/, '.mjs');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, outputText);
}

/** Transpile `entries` (repo-relative .ts paths) into one temp dir; returns an importer for them. */
export function transpile(entries, prefix = 'domain-test-') {
  const out = mkdtempSync(join(tmpdir(), prefix));
  const seen = new Set();
  for (const entry of entries) transpileGraph(join(ROOT, entry), out, seen);
  return (path) => import(pathToFileURL(join(out, path.replace(/\.ts$/, '.mjs'))).href);
}
