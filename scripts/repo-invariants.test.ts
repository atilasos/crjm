/**
 * Invariantes do repositório que antes viviam como prosa para agentes
 * (CLAUDE.md, .cursor/rules). Se um destes testes falhar, corrige o código
 * ou atualiza a exceção aqui com o motivo — não acrescentes prosa.
 */
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dir, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const pkg = JSON.parse(read('package.json')) as {
  scripts: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function walk(dir: string, accept: (path: string) => boolean): string[] {
  const out: string[] = [];
  if (!existsSync(join(root, dir))) return out; // docs may be pruned; the invariant still holds
  for (const entry of readdirSync(join(root, dir))) {
    if (entry === 'node_modules' || entry === 'target' || entry.startsWith('.')) continue;
    const rel = join(dir, entry);
    if (statSync(join(root, rel)).isDirectory()) out.push(...walk(rel, accept));
    else if (accept(rel)) out.push(rel);
  }
  return out;
}

describe('toolchain Bun', () => {
  // Bun substitui estas dependências (Bun.serve, bun:test, bun build, bun:sqlite, WebSocket nativo…).
  const FORBIDDEN = [
    'express', 'vite', 'webpack', 'esbuild', 'jest', 'vitest', 'ts-node', 'dotenv', 'ws',
    'better-sqlite3', 'ioredis', 'pg', 'postgres', 'execa',
  ];

  test('package.json não declara dependências que o Bun substitui', () => {
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(declared.filter((name) => FORBIDDEN.includes(name))).toEqual([]);
  });

  test('scripts usam bun/bunx, não npm/npx/yarn/pnpm', () => {
    const offenders = Object.entries(pkg.scripts)
      .filter(([, cmd]) => /(^|[\s;&|(])(npm|npx|yarn|pnpm)\s/.test(cmd))
      .map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  test('node só corre onde o Playwright sob Bun bloqueia no CDP', () => {
    // Motivo: connectOverCDP do Playwright pendura sob Bun (investigação no histórico git:
    // docs/research/playwright-bun-cdp-timeout.md).
    const NODE_ALLOWED = new Set(['test:cdp', 'i18n:ui']);
    const usesNode = Object.entries(pkg.scripts)
      .filter(([, cmd]) => /(^|[\s;&|(])node\s/.test(cmd))
      .map(([name]) => name);
    expect(usesNode.sort()).toEqual([...NODE_ALLOWED].sort());
  });

  test('lockfile é o do Bun', () => {
    const files = readdirSync(root);
    expect(files).toContain('bun.lock');
    expect(files.filter((f) => ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml'].includes(f))).toEqual([]);
  });
});

describe('motores WASM', () => {
  const crates = readdirSync(join(root, 'wasm'))
    .flatMap((dir) => {
      const base = join('wasm', dir);
      if (!statSync(join(root, base)).isDirectory()) return [];
      return walk(base, (p) => p.endsWith('Cargo.toml')).map((p) => relative(root, join(root, p)));
    })
    .map((toml) => {
      const name = /\[package\][^[]*?name\s*=\s*"([^"]+)"/s.exec(read(toml))?.[1];
      return { toml, name };
    })
    .filter((crate): crate is { toml: string; name: string } => Boolean(crate.name));

  test('cada crate WASM é construído pelo build.ts e verificado no CI', () => {
    const build = read('build.ts');
    const ci = read('.github/workflows/deploy.yml');
    const cdylibs = crates.filter(({ toml }) => /crate-type\s*=\s*\[[^\]]*"cdylib"/.test(read(toml)));
    expect(cdylibs.length).toBeGreaterThan(0);
    for (const { name } of cdylibs) {
      const module = name.replaceAll('-', '_');
      expect({ crate: name, inBuild: build.includes(module) || build.includes(name) }).toEqual({ crate: name, inBuild: true });
      expect({ crate: name, inCi: ci.includes(module) }).toEqual({ crate: name, inCi: true });
    }
  });
});

describe('treino e inferência', () => {
  test('regras Python: só rules.py chama _captures_after_placement (muta o tabuleiro)', () => {
    // A API pública é rules.play, que trabalha sobre uma cópia.
    const callers = walk('training', (p) => p.endsWith('.py'))
      .filter((p) => !p.endsWith('atari_go/rules.py'))
      .filter((p) => /_captures_after_placement\s*\(/.test(read(p)));
    expect(callers).toEqual([]);
  });

  test('contentores de inferência não usam rearranque automático', () => {
    // Política: arranque manual (--restart no / --restart=no) para a GPU ficar livre.
    const files = [
      ...walk('training', (p) => /\.(service|md|sh|env\.example)$/.test(p) || p.endsWith('Dockerfile')),
      ...walk('docs/deployment', (p) => p.endsWith('.md')),
    ];
    const offenders = files.filter((p) => /--restart[ =](always|unless-stopped|on-failure)/.test(read(p)));
    expect(offenders).toEqual([]);
  });
});
