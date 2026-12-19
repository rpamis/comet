import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Run with the packaged Node. Outside the checkout, missing dependencies cannot
// silently resolve from the development installation above the build directory.
const [, , source, version] = process.argv;
const home = await mkdtemp(path.join(os.tmpdir(), 'comet desktop check '));
try {
  const runtime = path.join(home, 'comet');
  const project = path.join(home, 'project');
  await mkdir(path.join(project, 'openspec'), { recursive: true });
  await cp(source, runtime, { recursive: true, verbatimSymlinks: true });
  process.env.COMET_DATA_DIR = path.join(home, 'data');
  delete process.env.NODE_PATH;
  const manifest = JSON.parse(await readFile(path.join(runtime, 'package.json'), 'utf8'));
  for (const name of Object.keys(manifest.dependencies)) {
    await access(path.join(runtime, 'node_modules', name, 'package.json'));
  }
  const actual = execFileSync(
    process.execPath,
    ['--no-global-search-paths', path.join(runtime, 'bin/comet.js'), '--version'],
    {
      cwd: project,
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  assert.equal(actual.trim(), version);
  const { launchDesktopDashboard } = await import(
    pathToFileURL(path.join(runtime, 'dist/app/desktop/service-client.js')).href
  );
  const token = randomUUID();
  const service = await launchDesktopDashboard(runtime, process.execPath, project, token);
  try {
    const response = await fetch(new URL('/api/dashboard/projects', service.url), {
      headers: { 'X-Comet-Desktop': token },
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.status, 200);
    const { projects, currentProjectId } = await response.json();
    assert.ok(projects.some((item) => item.id === currentProjectId));
  } finally {
    await service.close();
  }
  console.log('Verified packaged Comet CLI and Dashboard service ' + version);
} finally {
  await rm(home, { recursive: true, force: true });
}
