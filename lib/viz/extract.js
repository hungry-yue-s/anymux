// Pure Node lightweight repository import/symbol & git diff fact extractor.
// Uses execFileSync with explicit arg arrays (zero shell interpolation / injection).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.nuxt',
  '.cache',
  'vendor',
  '.build',
  '.venv',
  '__pycache__',
  'target',
  '.anymux',
  '.claude',
  '.superpowers',
]);

const EXT_TO_LANG = Object.freeze({
  '.js': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jsx': 'javascript',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.py': 'python',
  '.go': 'go',
  '.rs': 'rust',
  '.swift': 'swift',
  '.java': 'java',
  '.kt': 'kotlin',
  '.rb': 'ruby',
  '.sh': 'shell',
  '.css': 'css',
  '.json': 'json',
  '.yml': 'yaml',
  '.yaml': 'yaml',
});

const RESOLVE_EXTS = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '/index.js', '/index.mjs', '/index.ts'];
const MAX_FILE_BYTES = 512 * 1024;
const SAFE_DIFF_RANGE_RE = /^[A-Za-z0-9._/^~:@-]+(?:\.{2,3}[A-Za-z0-9._/^~:@-]+)?$/;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isInsideRoot(rootAbs, targetAbs) {
  const rel = path.relative(rootAbs, targetAbs);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function runGit(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
      timeout: 10000,
    });
  } catch {
    return null;
  }
}

function runGitStrict(repoRoot, args) {
  try {
    return execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
      timeout: 10000,
    });
  } catch (err) {
    const stderr = (typeof err.stderr === 'string' ? err.stderr : err.stderr?.toString('utf8') || '').trim();
    const detail = stderr || err.message || 'git exited with non-zero status';
    throw new Error(detail);
  }
}

function parseGitDiffNameStatusZ(output) {
  const files = [];
  if (!output) return files;
  const tokens = output.split('\0');
  let i = 0;
  while (i < tokens.length) {
    const code = tokens[i++];
    if (!code) continue;
    if (code.startsWith('R')) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (newPath !== undefined) {
        files.push({ status: 'renamed', oldPath, path: newPath });
      }
    } else if (code.startsWith('C')) {
      const oldPath = tokens[i++];
      const newPath = tokens[i++];
      if (newPath !== undefined) {
        files.push({ status: 'added', oldPath, path: newPath });
      }
    } else {
      const filePath = tokens[i++];
      if (filePath !== undefined) {
        if (code === 'A') files.push({ status: 'added', path: filePath });
        else if (code === 'D') files.push({ status: 'removed', path: filePath });
        else files.push({ status: 'modified', path: filePath });
      }
    }
  }
  return files;
}

function extractGitDiff(repoRoot, diffSpec) {
  if (!diffSpec || typeof diffSpec !== 'string') return null;
  const range = diffSpec.trim();
  if (!range) return null;

  let args;
  if (range === 'staged' || range === 'cached') {
    args = ['diff', '--cached', '--relative', '--name-status', '-z', '-M', '--'];
  } else if (range === 'working' || range === 'unstaged') {
    args = ['diff', '--relative', '--name-status', '-z', '-M', '--'];
  } else {
    if (range.startsWith('-') || !SAFE_DIFF_RANGE_RE.test(range)) {
      throw new Error(`Unsafe git diff range: "${range}"`);
    }
    args = ['diff', '--relative', '--name-status', '-z', '-M', range, '--'];
  }

  let out;
  try {
    out = runGitStrict(repoRoot, args);
  } catch (err) {
    throw new Error(`Failed to extract git diff for "${range}": ${err.message}`);
  }
  return {
    range,
    files: parseGitDiffNameStatusZ(out),
  };
}

function analyzeSourceFile(relPath, content, language) {
  const rawLines = content.length === 0 ? [] : content.split(/\r?\n/);
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '' && content.endsWith('\n')) {
    rawLines.pop();
  }
  const exportsSet = new Set();
  const importsSet = new Set();
  const reExportsSet = new Set();
  const symbols = [];
  const seenSymbol = new Set();

  const addSymbol = (name, kind, line) => {
    if (!name) return;
    const key = `${kind}:${name}:${line}`;
    if (seenSymbol.has(key)) return;
    seenSymbol.add(key);
    symbols.push({ name, kind, line });
  };

  if (language === 'javascript' || language === 'typescript') {
    // Side-effect static imports (e.g. `import './setup.js';`) kept separate from clause imports
    // so multi-statement files never swallow a side-effect import across a semicolon/newline.
    const sideEffectImportRe = /\bimport\s+['"]([^'"]+)['"]/g;
    for (const m of content.matchAll(sideEffectImportRe)) importsSet.add(m[1]);

    const clauseImportRe = /\bimport\s+(?:type\s+)?(?:[\w$*,\s{}\n\r]+?\s+from\s+)['"]([^'"]+)['"]/g;
    for (const m of content.matchAll(clauseImportRe)) importsSet.add(m[1]);

    const reExportRe = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^};]*\})\s+from\s+['"]([^'"]+)['"]/g;
    for (const m of content.matchAll(reExportRe)) {
      importsSet.add(m[1]);
      reExportsSet.add(m[1]);
    }

    const dynImportRe = /\b(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (const m of content.matchAll(dynImportRe)) importsSet.add(m[1]);

    // Line-by-line exports & top-level symbols
    rawLines.forEach((line, i) => {
      const lineNo = i + 1;

      const expFn = line.match(/^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
      if (expFn) {
        exportsSet.add(expFn[1]);
        addSymbol(expFn[1], 'function', lineNo);
        return;
      }

      const expCls = line.match(/^\s*export\s+(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/);
      if (expCls) {
        exportsSet.add(expCls[1]);
        addSymbol(expCls[1], 'class', lineNo);
        return;
      }

      const expVar = line.match(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
      if (expVar) {
        exportsSet.add(expVar[1]);
        addSymbol(expVar[1], 'const', lineNo);
        return;
      }

      const expDefault = line.match(/^\s*export\s+default\b/);
      if (expDefault) {
        exportsSet.add('default');
        return;
      }

      const expList = line.match(/^\s*export\s*\{([^}]+)\}(?!\s*from)/);
      if (expList) {
        for (const token of expList[1].split(',')) {
          const cleaned = token.trim().split(/\s+as\s+/);
          const name = (cleaned[1] || cleaned[0] || '').trim();
          if (name) exportsSet.add(name);
        }
        return;
      }

      const cjsExp = line.match(/^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/);
      if (cjsExp) {
        exportsSet.add(cjsExp[1]);
        return;
      }

      const fnMatch = line.match(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
      if (fnMatch) {
        addSymbol(fnMatch[1], 'function', lineNo);
        return;
      }

      const clsMatch = line.match(/^\s*class\s+([A-Za-z_$][\w$]*)\b/);
      if (clsMatch) {
        addSymbol(clsMatch[1], 'class', lineNo);
      }
    });
  } else if (language === 'python') {
    rawLines.forEach((line, i) => {
      const lineNo = i + 1;
      const fromImp = line.match(/^\s*from\s+([\w.]+)\s+import\s+/);
      if (fromImp) importsSet.add(fromImp[1]);
      const imp = line.match(/^\s*import\s+([\w.]+)/);
      if (imp) importsSet.add(imp[1]);

      const defM = line.match(/^def\s+([A-Za-z_]\w*)\s*\(/);
      if (defM) {
        exportsSet.add(defM[1]);
        addSymbol(defM[1], 'function', lineNo);
      }
      const clsM = line.match(/^class\s+([A-Za-z_]\w*)\b/);
      if (clsM) {
        exportsSet.add(clsM[1]);
        addSymbol(clsM[1], 'class', lineNo);
      }
    });
  } else if (language === 'go') {
    for (const m of content.matchAll(/^\s*import\s+"([^"]+)"/gm)) importsSet.add(m[1]);
    rawLines.forEach((line, i) => {
      const lineNo = i + 1;
      const fnM = line.match(/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/);
      if (fnM) {
        if (/^[A-Z]/.test(fnM[1])) exportsSet.add(fnM[1]);
        addSymbol(fnM[1], 'function', lineNo);
      }
      const typeM = line.match(/^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/);
      if (typeM) {
        if (/^[A-Z]/.test(typeM[1])) exportsSet.add(typeM[1]);
        addSymbol(typeM[1], typeM[2], lineNo);
      }
    });
  } else if (language === 'swift') {
    rawLines.forEach((line, i) => {
      const lineNo = i + 1;
      const impM = line.match(/^\s*import\s+([A-Za-z_]\w*)/);
      if (impM) importsSet.add(impM[1]);
      const declM = line.match(/^\s*(?:public|open|internal|final)?\s*(class|struct|enum|protocol|func)\s+([A-Za-z_]\w*)/);
      if (declM) {
        if (/^\s*(?:public|open)\b/.test(line)) exportsSet.add(declM[2]);
        addSymbol(declM[2], declM[1] === 'func' ? 'function' : declM[1], lineNo);
      }
    });
  } else if (language === 'rust') {
    rawLines.forEach((line, i) => {
      const lineNo = i + 1;
      const useM = line.match(/^\s*use\s+([^;]+);/);
      if (useM) importsSet.add(useM[1].trim());
      const declM = line.match(/^\s*(pub\s+)?(?:async\s+)?(fn|struct|enum|trait)\s+([A-Za-z_]\w*)/);
      if (declM) {
        if (declM[1]) exportsSet.add(declM[3]);
        addSymbol(declM[3], declM[2] === 'fn' ? 'function' : declM[2], lineNo);
      }
    });
  }

  return {
    path: relPath,
    language,
    lines: rawLines.length,
    exports: [...exportsSet],
    imports: [...importsSet],
    reExports: [...reExportsSet],
    symbols,
  };
}

function resolveLocalImport(repoRootAbs, fromRelPath, spec) {
  if (!spec || typeof spec !== 'string') return null;
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;

  const fromDir = path.dirname(path.resolve(repoRootAbs, fromRelPath));
  const base = path.resolve(fromDir, spec);
  if (!isInsideRoot(repoRootAbs, base)) return null;

  for (const ext of RESOLVE_EXTS) {
    const cand = ext ? `${base}${ext}` : base;
    if (!isInsideRoot(repoRootAbs, cand)) continue;
    try {
      const st = fs.statSync(cand);
      if (st.isFile()) {
        return toPosix(path.relative(repoRootAbs, cand));
      }
    } catch {
      // continue trying extensions
    }
  }
  return null;
}

function walkSourceFiles(rootAbs, startAbs, maxFiles) {
  const results = [];
  let truncated = false;

  function visit(dirAbs) {
    if (results.length >= maxFiles) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const ent of entries) {
      if (results.length >= maxFiles) {
        truncated = true;
        return;
      }
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dirAbs, ent.name);
      if (ent.isDirectory()) {
        if (IGNORED_DIRS.has(ent.name)) continue;
        visit(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!EXT_TO_LANG[ext]) continue;
        results.push(toPosix(path.relative(rootAbs, full)));
      }
    }
  }

  const st = fs.statSync(startAbs);
  if (st.isFile()) {
    results.push(toPosix(path.relative(rootAbs, startAbs)));
  } else if (st.isDirectory()) {
    visit(startAbs);
  }
  return { relPaths: results, truncated };
}

export function extractRepoFacts({ repoRoot, scope, entry, diff, maxFiles = 80 } = {}) {
  const rootAbs = path.resolve(repoRoot || process.cwd());
  if (!fs.existsSync(rootAbs) || !fs.statSync(rootAbs).isDirectory()) {
    throw new Error(`Invalid repoRoot directory: ${rootAbs}`);
  }
  const rootReal = fs.realpathSync(rootAbs);
  const cap = Math.max(1, Math.min(500, Number(maxFiles) || 80));

  const commit = runGit(rootAbs, ['rev-parse', '--short', 'HEAD'])?.trim() || null;
  const branch = runGit(rootAbs, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() || null;
  const diffResult = diff ? extractGitDiff(rootAbs, diff) : null;

  const selectedRelPaths = [];
  const selectedSet = new Set();
  let truncated = false;

  const isEligibleRelPath = (clean) => {
    const abs = path.resolve(rootAbs, clean);
    if (!isInsideRoot(rootAbs, abs)) return false;
    try {
      const st = fs.statSync(abs);
      if (!st.isFile() || st.size > MAX_FILE_BYTES) return false;
      const real = fs.realpathSync(abs);
      if (!isInsideRoot(rootReal, real)) return false;
    } catch {
      return false;
    }
    return true;
  };

  const addRelPath = (rel) => {
    const clean = toPosix(rel);
    if (selectedSet.has(clean)) return false;
    if (!isEligibleRelPath(clean)) return false;
    if (selectedRelPaths.length >= cap) {
      truncated = true;
      return false;
    }
    selectedSet.add(clean);
    selectedRelPaths.push(clean);
    return true;
  };

  // Validate scope if supplied
  let scopeAbs = rootAbs;
  if (scope) {
    scopeAbs = path.resolve(rootAbs, scope);
    if (!isInsideRoot(rootAbs, scopeAbs)) {
      throw new Error(`Scope escapes repoRoot: "${scope}"`);
    }
    if (!fs.existsSync(scopeAbs)) {
      throw new Error(`Scope path does not exist: "${scope}"`);
    }
    if (!isInsideRoot(rootReal, fs.realpathSync(scopeAbs))) {
      throw new Error(`Scope symlink escapes repoRoot: "${scope}"`);
    }
  }

  // Mode 1: BFS from entry file following local imports
  if (entry) {
    const entryAbs = path.resolve(rootAbs, entry);
    if (!isInsideRoot(rootAbs, entryAbs)) {
      throw new Error(`Entry escapes repoRoot: "${entry}"`);
    }
    let entryStat;
    try {
      entryStat = fs.statSync(entryAbs);
    } catch {
      throw new Error(`Entry file does not exist: "${entry}"`);
    }
    if (!entryStat.isFile()) {
      throw new Error(`Entry file does not exist: "${entry}"`);
    }
    if (!isInsideRoot(rootReal, fs.realpathSync(entryAbs))) {
      throw new Error(`Entry symlink escapes repoRoot: "${entry}"`);
    }
    if (entryStat.size > MAX_FILE_BYTES) {
      throw new Error(
        `Entry file "${entry}" exceeds max size limit (${entryStat.size} > ${MAX_FILE_BYTES} bytes)`,
      );
    }
    const entryRel = toPosix(path.relative(rootAbs, entryAbs));
    const queue = [];
    if (addRelPath(entryRel)) {
      queue.push(entryRel);
    }

    while (queue.length > 0) {
      const curRel = queue.shift();
      const abs = path.resolve(rootAbs, curRel);
      const ext = path.extname(curRel).toLowerCase();
      const lang = EXT_TO_LANG[ext] || 'text';
      let content = '';
      try {
        content = fs.readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      const analyzed = analyzeSourceFile(curRel, content, lang);
      for (const imp of analyzed.imports) {
        const resolved = resolveLocalImport(rootAbs, curRel, imp);
        if (!resolved) continue;
        if (addRelPath(resolved)) {
          queue.push(resolved);
        } else if (truncated) {
          break;
        }
      }
      if (truncated) break;
    }
  } else if (diffResult && !scope) {
    // Mode 2: Prioritize diff files + 1-hop local imports
    const seeds = [];
    for (const f of diffResult.files) {
      if (f.status === 'removed') continue;
      if (addRelPath(f.path)) seeds.push(f.path);
    }
    for (const seedRel of seeds) {
      if (truncated) break;
      const abs = path.resolve(rootAbs, seedRel);
      const ext = path.extname(seedRel).toLowerCase();
      const lang = EXT_TO_LANG[ext] || 'text';
      try {
        const content = fs.readFileSync(abs, 'utf8');
        const analyzed = analyzeSourceFile(seedRel, content, lang);
        for (const imp of analyzed.imports) {
          const resolved = resolveLocalImport(rootAbs, seedRel, imp);
          if (resolved) {
            addRelPath(resolved);
            if (truncated) break;
          }
        }
      } catch {
        // skip unreadable file
      }
    }
    if (selectedRelPaths.length === 0) {
      const walked = walkSourceFiles(rootAbs, scopeAbs, cap);
      truncated = walked.truncated;
      for (const rel of walked.relPaths) addRelPath(rel);
    }
  } else {
    // Mode 3: Deterministic directory walk under scope (or repoRoot)
    const walked = walkSourceFiles(rootAbs, scopeAbs, cap);
    truncated = walked.truncated;
    for (const rel of walked.relPaths) addRelPath(rel);
  }

  // Analyze all selected files
  const analyzedMap = new Map();
  const files = [];
  const languages = {};
  let totalLines = 0;

  for (const rel of selectedRelPaths) {
    const abs = path.resolve(rootAbs, rel);
    const ext = path.extname(rel).toLowerCase();
    const language = EXT_TO_LANG[ext] || 'text';
    let content;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    // Skip binary files containing NUL bytes
    if (content.includes('\0')) continue;

    const info = analyzeSourceFile(rel, content, language);
    analyzedMap.set(rel, info);
    languages[language] = (languages[language] || 0) + 1;
    totalLines += info.lines;

    files.push({
      path: info.path,
      language: info.language,
      lines: info.lines,
      exports: info.exports,
      imports: info.imports,
      symbols: info.symbols,
    });
  }

  // Resolve internal dependency edges among extracted files
  const edges = [];
  const edgeSeen = new Set();
  for (const info of analyzedMap.values()) {
    const reExpSet = new Set(info.reExports);
    for (const imp of info.imports) {
      const target = resolveLocalImport(rootAbs, info.path, imp);
      if (!target || !analyzedMap.has(target) || target === info.path) continue;
      const kind = reExpSet.has(imp) ? 're-export' : 'import';
      const key = `${info.path}->${target}:${kind}`;
      if (edgeSeen.has(key)) continue;
      edgeSeen.add(key);
      edges.push({ from: info.path, to: target, kind });
    }
  }

  return {
    repoRoot: rootAbs,
    commit,
    branch,
    diff: diffResult,
    files,
    edges,
    summary: {
      fileCount: files.length,
      edgeCount: edges.length,
      totalLines,
      languages,
      truncated,
      diffCount: diffResult ? diffResult.files.length : 0,
    },
  };
}
