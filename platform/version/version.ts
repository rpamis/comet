import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

declare const __COMET_VERSION__: string | undefined;

function readCurrentVersion(): string {
  if (typeof __COMET_VERSION__ === 'string' && __COMET_VERSION__.length > 0) {
    return __COMET_VERSION__;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const relativePath of ['../../package.json', '../../../package.json']) {
    const candidate = path.resolve(here, relativePath);
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: string };
      if (typeof pkg.version === 'string') return pkg.version;
    }
  }
  throw new Error('Unable to locate package.json for current version');
}

// Resolved lazily on first use so that importing this module (which every CLI
// invocation does via commander's `.version()`) no longer opens and parses
// package.json at module load. The value is stable for the process lifetime,
// so a single memoized read is sufficient.
let cachedVersion: string | null = null;

const PACKAGE_NAME = '@rpamis/comet';
const REGISTRY_URL = `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;

export interface VersionCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  checked: boolean;
  gitHead?: string;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;

export function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(version);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4]?.split('.') ?? [],
  };
}

function comparePrereleaseIdentifiers(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) {
    if (left.length === right.length) return 0;
    return left.length === 0 ? 1 : -1;
  }

  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const leftPart = left[index];
    const rightPart = right[index];
    if (leftPart === undefined) return -1;
    if (rightPart === undefined) return 1;
    if (leftPart === rightPart) continue;

    const leftNumeric = /^\d+$/u.test(leftPart);
    const rightNumeric = /^\d+$/u.test(rightPart);
    if (leftNumeric && rightNumeric) return Number(leftPart) - Number(rightPart);
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1;
    return leftPart < rightPart ? -1 : 1;
  }
  return 0;
}

export function compareSemverVersions(left: ParsedSemver, right: ParsedSemver): number {
  for (const field of ['major', 'minor', 'patch'] as const) {
    if (left[field] !== right[field]) return left[field] - right[field];
  }
  return comparePrereleaseIdentifiers(left.prerelease, right.prerelease);
}

function compareLegacyNumericVersions(a: string, b: string): number {
  const parseParts = (version: string): number[] =>
    version
      .replace(/^v/, '')
      .split('.')
      .map((part) => {
        const numeric = parseInt(part, 10);
        return Number.isNaN(numeric) ? 0 : numeric;
      });

  const partsA = parseParts(a);
  const partsB = parseParts(b);
  const len = Math.max(partsA.length, partsB.length);

  for (let i = 0; i < len; i++) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA !== numB) return numA - numB;
  }

  return 0;
}

/**
 * Compare two semver version strings.
 * Returns a positive number if a > b, negative if a < b, 0 if equal.
 */
export function compareVersions(a: string, b: string): number {
  const parsedA = parseSemver(a);
  const parsedB = parseSemver(b);
  if (parsedA && parsedB) return compareSemverVersions(parsedA, parsedB);
  return compareLegacyNumericVersions(a, b);
}

/**
 * Get the current installed Comet version from package.json.
 */
export function getCurrentVersion(): string {
  if (cachedVersion === null) {
    cachedVersion = readCurrentVersion();
  }
  return cachedVersion;
}

/**
 * Fetch the latest version from the npm registry.
 * Returns null if the registry is unreachable or the request fails.
 */
async function getLatestRelease(): Promise<{ version: string; gitHead?: string } | null> {
  const { default: https } = await import('https');
  return new Promise((resolve) => {
    const request = https.get(REGISTRY_URL, { timeout: 5000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }

      let data = '';
      res.on('data', (chunk: string) => {
        data += chunk;
      });

      res.on('end', () => {
        try {
          const { version, gitHead } = JSON.parse(data) as Record<string, unknown>;
          resolve(
            typeof version === 'string'
              ? {
                  version,
                  ...(typeof gitHead === 'string' && /^[a-f\d]{40}$/u.test(gitHead)
                    ? { gitHead }
                    : {}),
                }
              : null,
          );
        } catch {
          resolve(null);
        }
      });
    });

    request.on('error', () => resolve(null));
    request.on('timeout', () => {
      request.destroy();
      resolve(null);
    });
  });
}

export async function getLatestVersion(): Promise<string | null> {
  return (await getLatestRelease())?.version ?? null;
}

/**
 * Check for available updates.
 * Silently returns a "not checked" result if the registry is unreachable.
 */
export async function checkForUpdate(): Promise<VersionCheckResult> {
  const currentVersion = getCurrentVersion();
  const latest = await getLatestRelease();

  if (!latest) {
    return {
      currentVersion,
      latestVersion: null,
      hasUpdate: false,
      checked: false,
    };
  }

  return {
    currentVersion,
    latestVersion: latest.version,
    hasUpdate: compareVersions(latest.version, currentVersion) > 0,
    checked: true,
    ...(latest.gitHead ? { gitHead: latest.gitHead } : {}),
  };
}

/**
 * Format and print version info to the console.
 * Used by `comet init` and `comet update` at the start of command output.
 */
export async function printVersionInfo(
  log: (message: string) => void,
): Promise<VersionCheckResult> {
  const result = await checkForUpdate();

  log(`  Comet v${result.currentVersion}`);

  if (!result.checked) {
    // Registry unreachable — skip silently per requirement #6
    return result;
  }

  if (result.hasUpdate) {
    log(
      `  New version v${result.latestVersion} available. Run 'npm update -g ${PACKAGE_NAME}' to upgrade.`,
    );
  } else {
    log(`  You are on the latest version.`);
  }

  return result;
}
