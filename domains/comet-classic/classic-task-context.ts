import { taskContextRequest } from '../workflow-contract/task-context.js';
import type { ClassicState } from './classic-state.js';

export function classicTaskContextRequest(
  state: ClassicState,
  projectRoot: string,
  sessionId?: string,
  change?: string,
  stepId?: string,
) {
  const operation = stepId?.endsWith('.build.execute')
    ? 'edit'
    : stepId?.endsWith('.verify.run')
      ? 'verify'
      : undefined;
  return taskContextRequest({
    workflow: 'classic',
    change,
    phase: state.phase,
    operation,
    language: state.language ?? 'en',
    projectRoot,
    sessionId,
    instruction:
      state.language === 'zh-CN'
        ? '原始请求缺失时从当前 proposal、specs 和任务范围恢复目标。交接阶段、范围和此请求，显式检索用接收方自己的会话标识。偏好与已确认的执行方式、TDD 或审查配置冲突时说明差异，配置变更仍走现有确认流程。不得静默替换固定 Skill 或跳过必需审查。记忆不写入设计交接产物或批准哈希。'
        : 'Recover a missing goal from the current proposal, specs and scope. Pass the phase, scope and request to child Agents. Use the receiving session ID for explicit retrieval. Explain conflicts with confirmed execution, TDD or review settings and obtain required approval for changes. Preserve fixed Skills and required reviews. Keep memory out of design handoffs and approval hashes.',
  });
}
