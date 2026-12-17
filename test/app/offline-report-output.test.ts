import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { creatorDiffCommand, creatorSuggestCommand } from '../../app/commands/creator.js';
import { evalCommand } from '../../app/commands/eval.js';

const creator = vi.hoisted(() => ({
  readCreatorRunRecord: vi.fn(),
  readCreatorRunProjection: vi.fn(),
  compareCreatorPlans: vi.fn(),
  previewCreatorRevision: vi.fn(),
}));
const reports = vi.hoisted(() => ({
  readEvalRun: vi.fn(),
  diagnoseEvalRun: vi.fn(),
  compareEvalRuns: vi.fn(),
  evalCoverageGuidance: vi.fn(),
  compareEvalCoverage: vi.fn(),
}));
vi.mock('../../domains/workflow-creation/index.js', () => creator);
vi.mock('../../domains/eval/index.js', () => reports);

const project = path.resolve('fixture');
const lines: string[] = [];
beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation((line) => {
    lines.push(String(line));
  });
});
afterEach(() => {
  lines.length = 0;
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('compares the requested Creator plans and distinguishes no changes from no baseline', async () => {
  const current = { runId: 'new', actionId: 'a2' };
  const base = { runId: 'old', actionId: 'a1' };
  const diff = { current, base, changes: { steps: { added: ['lint'], removed: [] } } };
  creator.readCreatorRunRecord.mockImplementation(
    (_, id) => ({ new: current, old: base })[id as 'new' | 'old'],
  );
  creator.compareCreatorPlans.mockReturnValue(diff);
  await creatorDiffCommand('new', { project, base: 'old' });
  expect(creator.compareCreatorPlans).toHaveBeenCalledWith(current, base);
  expect(lines).toEqual(['old (a1) → new (a2)', 'steps · added: lint']);
  await creatorDiffCommand('new', { project, json: true });
  expect(JSON.parse(lines.at(-1)!)).toEqual(diff);
  creator.compareCreatorPlans.mockReturnValueOnce({ current, base, changes: {} });
  await creatorDiffCommand('new', { project });
  expect(lines.at(-1)).toBe('No plan changes.');
  creator.compareCreatorPlans.mockReturnValueOnce(null);
  await expect(creatorDiffCommand('new', { project })).rejects.toThrow('--base');
  await expect(creatorDiffCommand('missing', { project })).rejects.toThrow('not found');
});

it('previews a Creator revision and keeps proposed tests separate from approved work', async () => {
  const run = { id: 'draft' };
  const view = {
    status: 'available',
    evalRunId: 'r1',
    reason: 'uncovered path',
    findings: [{ caseId: 'c1', check: 'lint', next: 'inspect the output' }],
    suggestions: [{ target: 'validate', instruction: 'add a case', test: { id: 'negative' } }],
    reviseAt: 'design',
  };
  creator.readCreatorRunProjection.mockResolvedValue({ run });
  creator.previewCreatorRevision.mockResolvedValue(view);
  await creatorSuggestCommand('draft', { project, evalRun: 'r1' });
  expect(creator.previewCreatorRevision).toHaveBeenCalledWith(project, run, 'r1');
  expect(lines).toContain('c1 · lint · inspect the output');
  expect(lines.join('\n')).toContain('Draft workflowTests entry: {"id":"negative"}');
  expect(lines.at(-1)).toContain('No action was taken');
  await creatorSuggestCommand('draft', { project, json: true });
  expect(JSON.parse(lines.at(-1)!)).toEqual(view);
  creator.readCreatorRunProjection.mockResolvedValueOnce(null);
  await expect(creatorSuggestCommand('missing', { project })).rejects.toThrow('not found');
});

it('prints evidence from an existing diagnostic report without requesting case content', async () => {
  const run = { runId: 'saved' };
  const diagnosis = {
    ...run,
    conclusion: 'blocked',
    passed: 1,
    total: 2,
    integrity: 'complete',
    findings: [
      {
        category: 'validation',
        basis: 'log',
        caseId: 'a',
        check: 'delivery',
        evidence: ['no commit'],
        artifacts: ['report.json'],
        next: 'check status',
      },
    ],
  };
  reports.readEvalRun.mockResolvedValue(run);
  reports.diagnoseEvalRun.mockReturnValue(diagnosis);
  const options = { diagnose: 'saved', project };
  await expect(evalCommand(undefined, options)).resolves.toBe(0);
  expect(reports.readEvalRun).toHaveBeenCalledWith(project, 'saved', { includeCaseContent: false });
  expect(lines).toEqual([
    'saved · blocked · 1/2 · complete',
    '[validation · log] a\ndelivery\nno commit\nreport.json\ncheck status',
  ]);
  await evalCommand(undefined, { ...options, json: true });
  expect(JSON.parse(lines.at(-1)!)).toEqual(diagnosis);
});

it('compares stored coverage without counting observed steps as executed', async () => {
  const candidate = { runId: 'candidate' };
  const view = {
    ...candidate,
    status: 'available',
    reasons: [],
    missingFields: ['timing'],
    coveredSteps: ['a', 'b'],
    executedSteps: ['a'],
    recovery: 'unknown',
    suggestions: [{ target: 'b', instruction: 'test rejection' }],
  };
  const comparison = {
    baseline: 'before',
    comparable: true,
    reasons: [],
    configurationChanges: ['agent'],
    steps: { added: ['b'] },
    executedSteps: {},
    choices: {},
    recoveredActions: {},
  };
  reports.compareEvalRuns.mockResolvedValue({ candidate });
  reports.evalCoverageGuidance.mockReturnValue(view);
  reports.compareEvalCoverage.mockReturnValue(comparison);
  const options = { coverage: 'candidate', baseline: 'before', project };
  await expect(evalCommand(undefined, options)).resolves.toBe(0);
  expect(reports.compareEvalRuns).toHaveBeenCalledWith(project, 'candidate', 'before');
  expect(reports.evalCoverageGuidance).toHaveBeenCalledWith(candidate);
  expect(lines[0]).toContain('Observed steps: 2 · Executed steps: 1');
  expect(lines[0]).toContain('Unknown fields: timing');
  expect(lines[0]).toContain('steps · added: b');
  expect(lines[0]).toContain('Configuration changes: agent');
  await evalCommand(undefined, { ...options, json: true });
  expect(JSON.parse(lines.at(-1)!)).toEqual({ ...view, comparison });
  reports.readEvalRun.mockResolvedValue(candidate);
  await evalCommand(undefined, { project, coverage: 'candidate', json: true });
  expect(JSON.parse(lines.at(-1)!)).toEqual({ ...view, comparison: null });
});

it('rejects ambiguous report requests before accessing stored results', async () => {
  await expect(evalCommand('target', { diagnose: 'run' })).rejects.toThrow('--diagnose');
  await expect(evalCommand(undefined, { coverage: '  ' })).rejects.toThrow('--coverage');
  await expect(evalCommand(undefined, { json: true })).rejects.toThrow('Use --json');
  expect(reports.readEvalRun).not.toHaveBeenCalled();
  expect(reports.compareEvalRuns).not.toHaveBeenCalled();
});
