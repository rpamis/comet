import { afterEach, expect, it, vi } from 'vitest';
import { checkDesktopRelease } from '../../../platform/install/desktop-update.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function asset(name: string) {
  return {
    name,
    state: 'uploaded',
    size: 500,
    digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: 'https://example.org/wrong',
  };
}
function release(fields: object) {
  return async () =>
    Response.json({
      draft: false,
      prerelease: false,
      tag_name: '0.6.10',
      assets: [],
      ...fields,
    });
}

it.each([
  ['win32', 'x64', 'windows-x64.exe'],
  ['darwin', 'arm64', 'macos-arm64.dmg'],
  ['linux', 'arm64', 'linux-arm64.AppImage'],
])(
  'chooses the matching stable %s installer from the official repository',
  async (platform, arch, suffix) => {
    const runtime = Object.create(process);
    Object.defineProperties(runtime, { platform: { value: platform }, arch: { value: arch } });
    vi.stubGlobal('process', runtime);
    vi.stubEnv('APPIMAGE', '/tmp/comet.AppImage');
    const name = 'Comet-Desktop-0.6.10-' + suffix;
    const request = release({
      assets: [asset('Comet-Desktop-0.6.10-windows-arm64.exe'), asset(name)],
    });
    await expect(checkDesktopRelease('0.6.9', request)).resolves.toMatchObject({
      version: '0.6.10',
      portable: suffix.endsWith('.AppImage'),
      name,
      url: 'https://github.com/rpamis/comet/releases/download/0.6.10/' + name,
    });
  },
);

it('never downgrades Desktop or offers unfinished or mismatched releases', async () => {
  await expect(checkDesktopRelease('0.7.0', release({}))).resolves.toBeNull();
  for (const fields of [
    { draft: true },
    { prerelease: true },
    { tag_name: '0.7.0-beta.1' },
    { tag_name: '../0.6.10' },
  ]) {
    await expect(checkDesktopRelease('0.6.2', release(fields))).rejects.toThrow('Invalid stable');
  }
  await expect(
    checkDesktopRelease('0.6.2', release({ assets: [asset('wrong.exe')] })),
  ).rejects.toThrow('No verifiable');
});
