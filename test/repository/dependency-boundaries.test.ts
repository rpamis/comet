import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { parse as parseToml } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const require = createRequire(import.meta.url);
const extractorRequire = createRequire(require.resolve('@microsoft/api-extractor/package.json'));
const minimatch = extractorRequire('minimatch') as {
  braceExpand(pattern: string): string[];
  Minimatch: new (
    pattern: string,
    options: { optimizationLevel: number; braceExpandMax?: number },
  ) => { set: unknown[]; match(path: string): boolean };
};

const readRepositoryFile = (path: string) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function expectPatchedVersions(versions: string[], minimum: string) {
  expect(versions.length).toBeGreaterThan(0);
  for (const version of versions) {
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    const actual = version.split('.').map(Number);
    const required = minimum.split('.').map(Number);
    const difference = actual
      .map((part, index) => part - required[index])
      .find((part) => part !== 0);
    expect(difference ?? 0, `${version} must be at least ${minimum}`).toBeGreaterThanOrEqual(0);
  }
}

describe('resolved dependency boundaries', () => {
  it('bounds optimized glob expansion while preserving ordinary matches', () => {
    // GHSA-g3hv-75wg-m249: repeated **/.. segments must honor the expansion limit.
    const options = { optimizationLevel: 2, braceExpandMax: 64 };
    // Patched releases reject an over-budget expansion before returning any partial matcher.
    expect(() => new minimatch.Minimatch(Array(8).fill('**/../a/b').join('/'), options)).toThrow(
      new RangeError("optimizationLevel 2: too many patterns from '**/..'"),
    );
    const ordinary = new minimatch.Minimatch('**/../a/b/**/../c/d', options);
    expect(ordinary.set.length).toBeLessThanOrEqual(options.braceExpandMax);
    expect(ordinary.match('../a/b/../c/d')).toBe(true);
    expect(ordinary.match('x/a/b/y/c/d')).toBe(true);
    expect(ordinary.match('x/a/b/y/c/no')).toBe(false);
  });

  it.each([
    // GHSA-p9q2-3w37-w9wr and GHSA-49wm-jrhm-7jr8
    ['minimatch', '11.0.25'],
    ['@isaacs/nonrecursive-glob-match', '1.1.11'],
    ['cross-spawn', '7.1.0'],
    ['dompurify', '3.5.0'],
    ['hono', '4.13.26'],
    ['es-toolkit', '1.53.1'],
    ['parse5', '8.1.1'],
    ['vite', '8.2.6'],
    ['tar', '8.2.1'],
    ['semver', '7.8.6'],
  ])('excludes vulnerable %s versions from both Node lockfiles', (name, minimum) => {
    const npm = JSON.parse(readRepositoryFile('package-lock.json')) as {
      packages: Record<string, { version?: string }>;
    };
    const pnpm = parseYaml(readRepositoryFile('pnpm-lock.yaml')) as {
      packages: Record<string, unknown>;
    };
    // The semver advisory applies only to the 7.x line.
    const affectedLine = (version: string) => name !== 'semver' || version.startsWith('7.');
    const npmVersions = Object.entries(npm.packages)
      .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
      .map(([, entry]) => entry.version!);
    const pnpmVersions = Object.keys(pnpm.packages)
      .filter((key) => key.startsWith(`${name}@`))
      .map((key) => key.slice(name.length + 1));
    for (const versions of [npmVersions, pnpmVersions]) {
      expectPatchedVersions(versions.filter(affectedLine), minimum);
      if (name === 'vite') {
        const minor83 = versions.filter((version) => version.startsWith('8.3.'));
        if (minor83.length) expectPatchedVersions(minor83, '8.3.7');
      }
    }
  });

  it.each([
    ['filelock', '4.3.0'],
    ['opentelemetry-api', '1.45.2'],
    ['langgraph', '1.2.14'],
    ['langgraph-sdk', '0.4.6'],
  ])('excludes vulnerable %s versions from the Python lockfile', (name, minimum) => {
    const lock = parseToml(readRepositoryFile('eval/uv.lock')) as unknown as {
      package: { name: string; version: string }[];
    };
    expectPatchedVersions(
      lock.package.filter((entry) => entry.name === name).map((entry) => entry.version),
      minimum,
    );
  });

  it.each(['orjson', 'pillow'])('keeps unpatched %s out of Python extras', (name) => {
    const lock = parseToml(readRepositoryFile('eval/uv.lock')) as unknown as {
      package: { name: string }[];
    };
    expect(lock.package.map((entry) => entry.name)).not.toContain(name);
  });

  it('resolves percent-encoded host references to the same JSON Schema', () => {
    // GHSA-hrr3-gc8f-f4qj: hostname normalization must precede reference lookup.
    const ajv = new Ajv();
    ajv.addSchema({ $id: '//a.com/schema', type: 'string' });

    const validate = ajv.compile({ $ref: '//%41.com/schema' });

    expect(validate('accepted')).toBe(true);
    expect(validate(42)).toBe(false);
  });

  it('bounds deeply nested API report glob expansion without stack exhaustion', () => {
    // GHSA-qhr7-859c-m2p7: output-count limits alone do not bound recursion.
    const nested = '{'.repeat(4000) + 'a,b' + '}'.repeat(4000);

    expect(() => minimatch.braceExpand(nested)).not.toThrow();
    expect(minimatch.braceExpand('src/{a,b}.ts')).toEqual(['src/a.ts', 'src/b.ts']);
  });
});
