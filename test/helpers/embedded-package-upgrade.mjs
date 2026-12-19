import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const [pinnedPackage, candidatePackage] = process.argv.slice(2);
assert.ok(
  pinnedPackage && candidatePackage,
  'Pass the installed pinned and candidate package roots',
);

const change = 'embedded-consumer-run';
const session = 'embedded-consumer-fixture';
const acceptance = 'Read the fixture response.';
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'comet-embedded-upgrade-'));
const cwd = path.join(temporaryRoot, 'project');
const home = path.join(temporaryRoot, 'home');
const env = {
  ...process.env,
  CI: 'true',
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: path.join(home, '.config'),
  XDG_DATA_HOME: path.join(home, '.local', 'share'),
  XDG_CACHE_HOME: path.join(home, '.cache'),
  COMET_DATA_DIR: path.join(home, '.comet'),
  COMET_DAEMON: 'off',
  COMET_NO_HINTS: '1',
};

function run(entry, args, input) {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd,
    env,
    input,
    encoding: 'utf8',
    timeout: 90_000,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return result;
}

function invoke(entry, args) {
  const result = run(entry, args);
  assert.equal(result.status, 0, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

async function consumer(packageRoot) {
  const root = await realpath(packageRoot);
  const cli = path.join(root, 'bin', 'comet.js');
  const { name, version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(name, '@rpamis/comet');
  assert.equal(invoke(cli, ['--version']).trim(), version);
  const assets = path.join(root, 'assets');
  const skillRoot = path.join(assets, 'skills-zh', 'comet-native');
  assert.match(await readFile(path.join(skillRoot, 'SKILL.md'), 'utf8'), /name: comet-native/);
  assert.match(
    await readFile(path.join(skillRoot, 'reference', 'commands.md'), 'utf8'),
    /native next/,
  );
  const rule = path.join(assets, 'skills', 'comet', 'rules', 'comet-workflow-guard.md');
  assert.match(await readFile(rule, 'utf8'), /Hook Router/);
  const router = path.join(assets, 'skills', 'comet', 'scripts', 'comet-hook-router.mjs');

  return {
    version,
    native(...args) {
      const raw = JSON.parse(invoke(cli, ['native', ...args, '--project-root', cwd, '--json']));
      assert.equal(raw.exitCode, 0);
      assert.ok(Object.keys(raw.data).length > 0);
      return raw.data;
    },
    hook(toolName, toolInput) {
      const input = JSON.stringify({
        hook_event_name: 'PreToolUse',
        cwd,
        session_id: session,
        tool_name: toolName,
        tool_input: toolInput,
      });
      const result = run(router, ['--platform', 'codex', '--project-root', cwd], input);
      if (result.status === 2) {
        assert.ok(result.stderr.includes(change), result.stderr);
        return 'deny';
      }
      assert.equal(result.status, 0, result.stderr);
      const output = result.stdout.trim();
      if (!output) return undefined;
      const hook = JSON.parse(output).hookSpecificOutput;
      if (hook?.permissionDecision === 'deny') {
        assert.ok(hook.permissionDecisionReason?.includes(change), output);
      }
      return hook?.permissionDecision;
    },
  };
}

const patch = { patch: '*** Begin Patch\n*** Add File: src/example.txt\n+fixture\n*** End Patch' };

try {
  await mkdir(path.join(cwd, 'src'), { recursive: true });
  await mkdir(home);
  const pinned = await consumer(pinnedPackage);
  pinned.native('init', '--language', 'zh-CN');
  const created = pinned.native('new', change, '--task', 'Verify an embedded package upgrade.');
  assert.equal(created.run.id, change);
  const shape = pinned.native('next', change, '--session', session).task;
  assert.equal(shape.role, 'shape');
  assert.equal(pinned.hook('apply_patch', patch), 'deny');
  assert.notEqual(pinned.hook('Read', { file_path: 'src/example.txt' }), 'deny');

  const brief = path.join(cwd, 'docs', 'comet', 'changes', change, 'brief.md');
  await writeFile(brief, `# 目标\n\nExercise an embedded Run.\n\n# 验收示例\n\n- ${acceptance}\n`);
  const shapeResult = path.join(cwd, 'shape-result.json');
  await writeFile(
    shapeResult,
    JSON.stringify({
      status: 'succeeded',
      output: { acceptance: [{ source: 'brief.md', text: acceptance }] },
    }),
  );
  pinned.native(
    'next',
    change,
    '--action',
    shape.actionId,
    '--session',
    session,
    '--result',
    shapeResult,
  );
  const before = pinned.native('status', change, '--details');
  const pending = before.run.waits.find((wait) => wait.status === 'pending');
  assert.equal(pending?.stepId, 'shape.confirm');

  const candidate = await consumer(candidatePackage);
  assert.notEqual(candidate.version, pinned.version);
  const recovered = candidate.native('status', change, '--details');
  assert.equal(recovered.run.id, before.run.id);
  assert.equal(recovered.run.revision, before.run.revision);
  assert.equal(recovered.run.waits.find((wait) => wait.status === 'pending')?.id, pending.id);
  assert.equal(recovered.details.state.acceptance[0].text, acceptance);
  assert.match(candidate.native('show', change).brief, /Exercise an embedded Run/);
  assert.equal(candidate.hook('apply_patch', patch), 'deny');
  assert.notEqual(candidate.hook('Read', { file_path: 'src/example.txt' }), 'deny');

  const approval = recovered.continuation.commandAlternatives.find(
    ({ name }) => name === 'confirm-shape',
  );
  const approvalArgs = approval.commandArgs.slice(
    2,
    approval.commandArgs.indexOf('--project-root'),
  );
  candidate.native(
    ...approvalArgs.map((arg) => (arg === '<summary>' ? 'Fixture-only approval' : arg)),
  );
  const builder = candidate.native('next', change, '--session', session).task;
  assert.equal(builder.role, 'build');
  assert.equal(builder.status, 'running');
  const advanced = candidate.native('status', change, '--details');
  assert.equal(advanced.run.id, change);
  assert.equal(advanced.phase, 'build');
  assert.equal(advanced.run.waits.find((wait) => wait.id === pending.id)?.status, 'resolved');
  assert.deepEqual(
    advanced.run.actions.filter((action) => action.stepId === 'shape.prepare').map(({ id }) => id),
    [shape.actionId],
  );
  assert.equal(
    advanced.run.actions.find((action) => action.id === builder.actionId)?.status,
    'running',
  );
  assert.notEqual(candidate.hook('apply_patch', patch), 'deny');
  console.log(
    `Embedded package ${pinned.version} → ${candidate.version}: resumed ${pending.id} and claimed ${builder.actionId}.`,
  );
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}
