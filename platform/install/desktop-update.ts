import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { hashFileRaceSafe } from '../fs/race-safe-read.js';
import { compareVersions, parseSemver } from '../version/version.js';

const execute = promisify(execFile);
const latest = 'https://api.github.com/repos/rpamis/comet/releases/latest';
const downloads = 'https://github.com/rpamis/comet/releases/download/';
type Fetch = (url: string, options: RequestInit) => Promise<Response>;

async function linuxFormat() {
  if (!process.env.APPIMAGE) {
    for (const [format, tool, flag] of [
      ['deb', 'dpkg-query', '-S'],
      ['rpm', 'rpm', '-qf'],
    ]) {
      try {
        await execute(tool, [flag, process.execPath], { timeout: 3000 });
        return format;
      } catch {
        // A package manager can be absent or have no record of this executable.
      }
    }
  }
  return 'AppImage';
}

export interface DesktopInstaller {
  portable: boolean;
  version: string;
  name: string;
  url: string;
  size: number;
  digest: string;
}

export async function checkDesktopRelease(
  currentVersion: string,
  request: Fetch,
): Promise<DesktopInstaller | null> {
  const response = await request(latest, {
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('GitHub release check failed: ' + response.status);
  const release = (await response.json()) as Record<string, unknown> | null;
  const tag = release?.tag_name;
  if (
    release?.draft !== false ||
    release.prerelease !== false ||
    typeof tag !== 'string' ||
    !/^v?\d+\.\d+\.\d+$/u.test(tag) ||
    !parseSemver(tag) ||
    !Array.isArray(release.assets)
  )
    throw new Error('Invalid stable Desktop release.');
  const version = tag.replace(/^v/u, '');
  if (compareVersions(version, currentVersion) <= 0) return null;

  const [target, ext] =
    process.platform === 'win32'
      ? ['windows', 'exe']
      : process.platform === 'darwin'
        ? ['macos', 'dmg']
        : ['linux', await linuxFormat()];
  const name = `Comet-Desktop-${version}-${target}-${process.arch}.${ext}`;
  const asset = release.assets.find((item: { name?: unknown }) => item?.name === name);
  if (
    asset?.state !== 'uploaded' ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    typeof asset.digest !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/u.test(asset.digest)
  ) {
    throw new Error('No verifiable Desktop installer for this system.');
  }
  return {
    version,
    portable: ext === 'AppImage',
    name,
    url: downloads + tag + '/' + name,
    size: asset.size,
    digest: asset.digest,
  };
}

export async function downloadDesktopInstaller(
  installer: DesktopInstaller,
  directory: string,
  request: Fetch,
  onProgress: (percent: number) => void,
) {
  const folder = await mkdtemp(path.join(directory, 'Comet-Desktop-'));
  const file = path.join(folder, installer.name);
  try {
    const response = await request(installer.url, {
      signal: AbortSignal.timeout(15 * 60_000),
      credentials: 'omit',
    });
    if (!response.ok || !response.body)
      throw new Error('Installer download failed: ' + response.status);
    let received = 0;
    let percent = 0;
    await pipeline(
      response.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length;
          if (received > installer.size) throw new Error('Unexpected installer size.');
          const next = Math.floor((100 * received) / installer.size);
          if (next > percent) {
            percent = next;
            onProgress(percent);
          }
          yield chunk;
        }
      },
      createWriteStream(file, { flags: 'wx', mode: 0o600 }),
    );
    const verified = await hashFileRaceSafe(file);
    if (verified.stat.size !== installer.size || 'sha256:' + verified.digest !== installer.digest)
      throw new Error('Installer does not match the GitHub release.');
    if (installer.portable) await chmod(file, 0o700);
    return { file, discard: () => rm(folder, { recursive: true, force: true }) };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}
