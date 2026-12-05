// What a check depends on, found from the code itself (tools/check.mjs, 2026-11-21: run only the checks a change can
// touch). depsOf(entries) follows every relative import (`import … from './x.js'`, `import('./x.js')`) from the
// entry files, and every other tool a file starts by name (a string like 'tools/models-check.mjs'), to the full set of
// project files they use. Library imports (`maplibre-gl`, `node:fs`) are not followed: package-lock.json stands for
// them. stampOf(files) is one SHA-256 of all those files' paths and contents (a missing file counts as "none"), so a
// check whose stamp is as when it last passed can be skipped: nothing it reads has changed.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// (fileURLToPath, not the URL's pathname: that one is percent-encoded, so in a folder with a space or å, ä, ö the
// root named a folder that isn't there, every file counted as "none" and a check once passed was skipped for good;
// v1 review r9-10)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const rel = p => relative(ROOT, p).replaceAll('\\', '/');
const CODE = /\.(m?js)$/;

// Relative imports and tools started by name, from one file's text.
function edges(file) {
  const text = readFileSync(join(ROOT, file), 'utf8'), out = new Set(), here = dirname(join(ROOT, file));
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g)) out.add(rel(resolve(here, m[1])));
  for (const m of text.matchAll(/['"`]((?:tools|fetcher|monitor|src)\/[\w./-]+\.m?js)['"`]/g)) out.add(m[1]);
  return [...out].filter(f => existsSync(join(ROOT, f)) && statSync(join(ROOT, f)).isFile());
}

// Every project code file the entries use (the entries included), sorted.
// An entry that is not there stops with its name (v1 review r9-10's rest): it was left out without a word, so a check
// whose tool had been renamed or deleted got a list without it (an empty one, when it was the only entry), its stamp
// stayed as when it last passed, and the check was "skipped, nothing it reads has changed" for good. Only the entries:
// a file named inside another's text and not there is still left out (edges), the text may name it without using it.
export function depsOf(...entries) {
  const seen = new Set(), todo = entries.flat();
  const gone = todo.filter(f => !existsSync(join(ROOT, f)) || !statSync(join(ROOT, f)).isFile());
  if (gone.length) throw new Error(`depsOf: no such file: ${gone.join(', ')} (looked for in ${ROOT}; renamed or deleted? name the file as it is now where depsOf is called)`);
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    if (CODE.test(f)) todo.push(...edges(f));
  }
  return [...seen].sort();
}

// Every file under a folder (relative to the project), e.g. filesIn('src'); a file name is itself.
export function filesIn(...paths) {
  const out = [];
  const walk = p => {
    const abs = join(ROOT, p);
    if (!existsSync(abs)) return;
    if (statSync(abs).isDirectory()) for (const n of readdirSync(abs)) walk(`${p}/${n}`);
    else out.push(p);
  };
  for (const p of paths.flat()) walk(p);
  return out.sort();
}

// A file's contents for a stamp. The project's own version number is left out (2026-12-03, the test review): a
// release changes it in package.json and package-lock.json, an input of every screen check, so the first check after
// every release ran ~20 minutes on code that had not changed.
function contentOf(f, abs) {
  const raw = readFileSync(abs);
  if (f !== 'package.json' && f !== 'package-lock.json') return raw;
  try {
    const j = JSON.parse(raw.toString('utf8'));
    delete j.version;
    if (j.packages?.['']) delete j.packages[''].version;
    return JSON.stringify(j);
  } catch { return raw; }
}

export function stampOf(files, extra = '') {
  const h = createHash('sha256').update(extra);
  for (const f of [...new Set(files)].sort()) {
    const abs = join(ROOT, f);
    h.update(`\n${f}:`);
    h.update(existsSync(abs) ? createHash('sha256').update(contentOf(f, abs)).digest('hex') : 'none');
  }
  return h.digest('hex');
}
