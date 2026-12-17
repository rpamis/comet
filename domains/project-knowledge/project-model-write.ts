import { resolveStableProjectId } from '../../platform/paths/project-identity.js';
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from '../workflow-contract/protected-project-path.js';
import {
  projectKnowledgeRecordFamily,
  type ProjectKnowledgeRecord,
  validateProjectKnowledgeRecordShape,
  type ProjectKnowledgeRecordSource,
} from './records.js';
import type { ProjectKnowledgeDiagnostic, ProjectKnowledgeProvider } from './types.js';
import { projectKnowledgeProviderName } from './provider-factory.js';

export interface ProjectModelInput {
  readonly id: string;
  readonly type: 'topology' | 'fact' | 'dependency';
  readonly title: string;
  readonly text: string;
  readonly paths?: readonly string[];
  readonly evidence: readonly string[];
  readonly dependsOn?: readonly string[];
}

function reference(value: string): ProjectKnowledgeRecordSource {
  const lines = /#L(\d+)(?:-L(\d+))?$/u.exec(value);
  if (!lines) return { source: value };
  return {
    source: value.slice(0, lines.index),
    lineStart: Number(lines[1]),
    ...(lines[2] ? { lineEnd: Number(lines[2]) } : {}),
  };
}

async function checkReference(root: string, ref: ProjectKnowledgeRecordSource) {
  const label = ref.source;
  if (ref.lineStart === undefined) {
    const file = await inspectProtectedProjectPath(root, label, { expected: 'file', label });
    if (!file.exists) throw new Error('找不到项目来源 ' + label);
    return;
  }
  const { bytes } = await readProtectedProjectFile(root, label, 1024 * 1024, { label });
  const text = bytes.toString('utf8');
  const lines = text.length === 0 ? 0 : text.replace(/\r?\n$/u, '').split('\n').length;
  if ((ref.lineEnd ?? ref.lineStart) > lines) throw new Error('来源行号超出文件范围 ' + label);
}

export async function checkProjectModelSources(
  root: string,
  record: ProjectKnowledgeRecord,
): Promise<ProjectKnowledgeDiagnostic[]> {
  if (!record.id.startsWith('model-')) return [];
  const diagnostics: ProjectKnowledgeDiagnostic[] = [];
  for (const { sources } of record.conclusions) {
    for (const ref of sources) {
      try {
        await checkReference(root, ref);
      } catch {
        diagnostics.push({
          code: 'project-model-source',
          message: '请重新核对项目记录的来源和行号 ' + ref.source,
        });
      }
    }
  }
  return diagnostics;
}

export async function recordProjectModel(
  root: string,
  provider: ProjectKnowledgeProvider,
  input: ProjectModelInput,
) {
  if (projectKnowledgeProviderName(provider) !== 'local')
    throw new Error('knowledge record 仅支持 Local Provider。');
  if (!/^model-[a-z0-9][a-z0-9._-]{0,104}$/u.test(input.id) || /-v-[a-f0-9]{12}$/u.test(input.id))
    throw new Error('请使用 model- 开头的稳定标识，避免与自动提取和历史记录冲突。');
  const sources = [...new Set(input.evidence)].map(reference);
  const targets = [...new Set(input.dependsOn)];
  if (targets.length && input.type !== 'dependency')
    throw new Error('--depends-on 仅适用于 dependency。');
  if (input.type === 'dependency' && !targets.length)
    throw new Error('请用 --depends-on 指定依赖的项目记录。');
  if (targets.length > 15) throw new Error('最多指定 15 个依赖，保留一条历史替代关系。');
  const projectId = resolveStableProjectId(root);
  const record = validateProjectKnowledgeRecordShape({
    id: input.id,
    projectId,
    type: input.type,
    title: input.title,
    summary: input.text,
    state: 'proven',
    authority: 'automatic',
    applicablePaths: input.paths ?? [],
    operations: [],
    conclusions: [{ text: input.text, sources }],
    relations: targets.map((targetId) => ({ type: 'depends-on', targetId, sources })),
    verification: [],
    applicationCount: 0,
    successCount: 0,
    failureCount: 0,
    updatedAt: new Date().toISOString(),
  });
  if (projectKnowledgeRecordFamily(record.type) !== 'project-model')
    throw new Error('只允许记录项目结构、事实和依赖。');
  for (const { sources } of record.conclusions)
    for (const ref of sources) await checkReference(root, ref);
  for (const relation of record.relations) {
    const id = relation.targetId;
    const result = await provider.query({ kind: 'get', id, projectId });
    if (
      id === record.id ||
      result.kind !== 'get' ||
      !result.record ||
      result.record.projectId !== projectId ||
      result.record.state === 'superseded' ||
      projectKnowledgeRecordFamily(result.record.type) !== 'project-model' ||
      (await checkProjectModelSources(root, result.record)).length > 0
    ) {
      throw new Error('请指定同一项目中其他有效的项目模型记录 ' + id);
    }
  }
  return provider.apply({ kind: 'upsert', record });
}
