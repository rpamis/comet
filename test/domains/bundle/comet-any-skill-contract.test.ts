import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { promises as fs } from 'fs';
import path from 'path';
import { ensureCliBuilt } from '../../helpers/ensure-cli-built.js';

const REPO_ROOT = path.resolve('');

async function readText(relative: string): Promise<string> {
  return fs.readFile(path.resolve(REPO_ROOT, relative), 'utf8');
}

async function readTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile() && entry.name.endsWith('.md'))
        result[path.relative(root, target).replace(/\\/gu, '/')] = await fs.readFile(
          target,
          'utf8',
        );
    }
  }
  await visit(root);
  return result;
}

function registeredEntries(root: string, home: string, command: string): Set<string> {
  const help = execFileSync(
    process.execPath,
    [path.join(root, 'bin/comet.js'), command, '--help'],
    {
      cwd: home,
      env: { ...process.env, HOME: home, USERPROFILE: home, COMET_DATA_DIR: home },
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  return new Set(Array.from(help.matchAll(/^  (?:-\w, )?([\w-]+)(?=\s|$)/gmu), (m) => m[1]!));
}

describe('comet-any skill contract', () => {
  it.each([
    ['assets/skills-zh/comet-any', '宿主只领取 `analyze`', '不领取或代回报这些机器 Action'],
    [
      'assets/skills/comet-any',
      'The host claims only `analyze`',
      'do not claim or return results for these machine Actions',
    ],
  ])(
    'creator %s delegates machine steps to the fixed executor through next',
    async (root, analysis, ownership) => {
      const reference = await readText(`${root}/reference/sdk-creation.md`);
      const skill = await readText(`${root}/SKILL.md`);
      expect(reference).toContain(analysis);
      expect(reference).toContain('compile / verify / eval-preview / evaluate / preview / install');
      expect(reference).toContain('`next`');
      expect(skill).toContain('comet creator next');
      expect(reference).toContain('creator-local');
      expect(reference).toContain(ownership);
    },
  );
  it('ships the SDK creator reference in both languages without retired authoring resources', async () => {
    const manifest = JSON.parse(await readText('assets/manifest.json')) as { skills: string[] };
    expect(manifest.skills.filter((ref) => ref.startsWith('comet-any/'))).toEqual([
      'comet-any/SKILL.md',
      'comet-any/agents/openai.yaml',
      'comet-any/reference/sdk-creation.md',
    ]);
    for (const root of ['assets/skills/comet-any', 'assets/skills-zh/comet-any']) {
      const entries = await fs.readdir(path.resolve(REPO_ROOT, root, 'reference'), {
        withFileTypes: true,
      });
      expect(entries.filter((entry) => entry.isFile()).map((entry) => entry.name)).toEqual([
        'sdk-creation.md',
      ]);
      for (const entry of entries.filter((item) => item.isDirectory()))
        expect(await fs.readdir(path.resolve(REPO_ROOT, root, 'reference', entry.name))).toEqual(
          [],
        );
    }
  });
  it('never references the non-existent find-skill command (en + zh)', async () => {
    for (const localeRoot of ['assets/skills/comet-any', 'assets/skills-zh/comet-any']) {
      const docs = await readTree(path.resolve(REPO_ROOT, localeRoot));
      for (const [file, content] of Object.entries(docs)) {
        expect(
          content.includes('find-skill'),
          `${localeRoot}/${file} still references find-skill`,
        ).toBe(false);
      }
    }
  });

  it('only references commands that are registered in the CLI', async () => {
    const root = process.env.COMET_TEST_PACKAGE_ROOT ?? REPO_ROOT;
    if (!process.env.COMET_TEST_PACKAGE_ROOT) await ensureCliBuilt(root);
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'comet-any-help-'));
    const entries = new Map<string, Set<string>>();
    function unregisteredReferences(content: string): string[] {
      const missing: string[] = [];
      const refs = content.matchAll(
        /comet\s+(bundle|creator|publish|skill|eval|runtime)\s+([\w-]+)/gu,
      );
      for (const match of refs) {
        const command = match[1]!;
        const available = entries.get(command) ?? registeredEntries(root, home, command);
        entries.set(command, available);
        if (!available.has(match[2]!)) missing.push(match[0]);
      }
      return missing;
    }
    try {
      for (const locale of ['skills', 'skills-zh']) {
        const docs = await readTree(path.join(root, 'assets', locale, 'comet-any'));
        for (const [file, content] of Object.entries(docs)) {
          expect(unregisteredReferences(content), `${locale}/comet-any/${file}`).toEqual([]);
        }
      }
      const invalid = ['comet eval --coverge', 'comet creator --coverage', 'comet runtime inspct'];
      expect(unregisteredReferences(invalid.join('\n'))).toEqual(invalid);
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  }, 180_000);

  it('documents SDK application material and actual confirmation requests', async () => {
    for (const root of ['assets/skills/comet-any', 'assets/skills-zh/comet-any']) {
      const reference = await readText(`${root}/reference/sdk-creation.md`);
      for (const term of [
        '@rpamis/comet/applications/compiler',
        'comet.workflow.application.plan.v1',
        'record-outcome',
        'resolve-wait',
        'confirm-plan',
        'confirm-install',
        'proposalHash',
        'proposal.workflowTests',
        'comet creator diff',
        '--base <',
        'comet runtime inspect',
        '--creator --project-root',
        'comet eval --coverage',
        '--baseline <',
      ])
        expect(reference).toContain(term);
    }
  });
  it('keeps comet-any guidance on eval evidence, not legacy benchmark commands (en + zh)', async () => {
    for (const localeRoot of ['assets/skills/comet-any', 'assets/skills-zh/comet-any']) {
      const docs = await readTree(path.resolve(REPO_ROOT, localeRoot));
      for (const forbidden of [
        'skill-creator provider',
        'benchmark provider',
        'benchmark-plan',
        'benchmark-record',
      ]) {
        for (const [file, content] of Object.entries(docs)) {
          expect(
            content.toLowerCase(),
            `${localeRoot}/${file} still references ${forbidden}`,
          ).not.toContain(forbidden);
        }
      }
    }
  });

  it('delegates actual work without requiring a fixed set of authoring roles', async () => {
    for (const root of ['assets/skills/comet-any', 'assets/skills-zh/comet-any']) {
      const skill = await readText(`${root}/SKILL.md`);
      expect(skill).not.toContain('authoring DAG');
      expect(skill).not.toContain('wave1');
      expect(skill).not.toContain('six responsibility-specific subagents');
      expect(skill).not.toContain('六个职责独立的 subagent');
      expect(skill).toContain('analyze');
      expect(skill).toContain('confirm-plan');
      expect(skill).toContain('confirm-install');
    }
  });
});
