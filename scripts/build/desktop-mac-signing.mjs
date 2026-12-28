import { execFileSync } from 'node:child_process';

export function macDesktopSigningOptions(env = process.env) {
  // An explicit Developer ID configuration still takes precedence. Otherwise
  // sign locally with an ad-hoc identity; do not ask Apple to notarize it.
  const developerIdentity = Boolean(env.CSC_LINK || (env.CSC_NAME && env.CSC_NAME !== '-'));
  return {
    hardenedRuntime: true,
    forceCodeSigning: true,
    ...(developerIdentity ? {} : { identity: '-', notarize: false }),
  };
}

export function verifyMacDesktopSignature(appPath, execute = execFileSync) {
  execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], {
    stdio: 'inherit',
    timeout: 120_000,
  });
}

export function requireMacDesktopInstallerSignature(platform, directoryOnly, verified) {
  if (platform === 'darwin' && !directoryOnly && !verified) {
    throw new Error('macOS desktop installer requires a verified app signature.');
  }
}
