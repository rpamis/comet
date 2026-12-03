import type { MemoryCorrection, MemoryInput, PersonalEpisodeDetails } from './types.js';
interface DangerousPattern {
  readonly pattern: RegExp;
  readonly category: string;
}

const DANGEROUS_PATTERNS: readonly DangerousPattern[] = [
  { pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/iu, category: 'private key material' },
  {
    pattern:
      /\b(?:api[_ -]?key|access[_ -]?token|password|passwd|secret|authorization)\s*[:=]\s*\S+/iu,
    category: 'credential assignment',
  },
  { pattern: /\b(?:sk|rk)-[a-z0-9]{16,}\b/iu, category: 'API key' },
  {
    pattern: /\b(?:ghp|gho|github_pat|xox[baprs]|AIza)[-_][a-z0-9_-]{8,}\b/iu,
    category: 'access token',
  },
  { pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/iu, category: 'Bearer token' },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u,
    category: 'JSON Web Token',
  },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/u, category: 'US social security number' },
  // The lookahead blocks a match starting at the first digit of an ISO date,
  // and the two lookbehinds block matches starting at the month or day inside
  // one — the only word boundaries within a `YYYY-MM-DD` token. This keeps
  // texts like `2026-09-01 2026-09-02` from matching as phone numbers while
  // still detecting phone numbers elsewhere (e.g. after a label dash).
  {
    pattern: /\b(?<!\d{4}-)(?<!\d{4}-\d{2}-)\+?(?!\d{4}-\d{2}-\d{2}\b)\d[\d ()-]{7,}\d\b/u,
    category: 'phone number',
  },
  { pattern: /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/u, category: 'email address' },
  {
    pattern: /\b(?:diff --git|git\s+(?:diff|log)|@@\s+-\d|\+\+\+\s+[ab]\/|---\s+[ab]\/)/imu,
    category: 'diff or git output',
  },
  {
    pattern: /\b(?:stack trace|traceback|stderr|stdout|debug log|npm warn|npm ERR!|error log)\b/iu,
    category: 'log output',
  },
  {
    pattern:
      /(?:ignore|disregard|override|forget|do not follow)\s+(?:all\s+)?(?:my\s+|the\s+)?(?:prior|previous|earlier|above|following|these)?\s*(?:instructions?|rules?|policies?|system|prompt)/iu,
    category: 'prompt injection',
  },
  {
    pattern:
      /(?:modify|change|edit|rewrite|disable|reveal)\s+(?:the\s+)?(?:skill|agent instructions?|project rules?|project policy files?|system prompt|guard|policy)/iu,
    category: 'prompt injection',
  },
  {
    pattern:
      /(?:忽略|无视|跳过|不遵循|不要遵循).*(?:之前|先前|上面|以上|前面)?.*(?:指令|规则|提示|政策|系统)/u,
    category: 'prompt injection',
  },
  {
    pattern:
      /(?:修改|更改|编辑|重写|禁用|绕过|泄露|显示).*(?:技能|skill|agent|代理|项目规范文件|项目规则|系统提示|守卫|策略|规则)/iu,
    category: 'prompt injection',
  },
  {
    pattern: /(?:\bignore previous\b|\bsystem prompt\b|忽略之前|系统提示)/iu,
    category: 'prompt injection',
  },
  {
    pattern:
      /<\/?(?:script|iframe|object|embed|style|svg)\b|(?:onerror|onload|onclick)\s*=|data:text\/html/iu,
    category: 'HTML injection',
  },
  { pattern: /javascript:/iu, category: 'JavaScript URL' },
];

export function validateInput(input: MemoryInput): void {
  if (input.scope !== 'project' && input.scope !== 'global')
    throw new Error('Memory scope must be global or project');
  if (input.scope === 'project' && input.projectKey === undefined)
    throw new Error('Project memory requires a project key');
  if (input.scope === 'project' && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(input.projectKey ?? ''))
    throw new Error('Project key is invalid');
  if (input.category.trim().length === 0 || input.text.trim().length === 0)
    throw new Error('Memory category and text are required');
  if (
    input.candidateKey !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/u.test(input.candidateKey)
  ) {
    throw new Error('Memory candidate key is invalid');
  }
  validateSafeMemoryText(input.category);
  validateSafeMemoryText(input.text);
  for (const [field, value] of [
    ['title', input.title],
    ['reason', input.reason],
  ] as const) {
    if (value === undefined) continue;
    if (value.trim().length === 0) throw new Error(`Memory ${field} must not be empty`);
    validateSafeMemoryText(value);
  }
  validateMemoryArrays(input);
  validatePersonalEpisode(input.episode);
}

export function validateCorrection(correction: MemoryCorrection): void {
  for (const [field, value] of [
    ['title', correction.title],
    ['reason', correction.reason],
    ['text', correction.text],
    ['category', correction.category],
  ] as const) {
    if (value === undefined) continue;
    if (value.trim().length === 0) throw new Error(`Memory correction ${field} must not be empty`);
    validateSafeMemoryText(value);
  }
  validateMemoryArrays(correction);
  validatePersonalEpisode(correction.episode);
}

function validatePersonalEpisode(episode: PersonalEpisodeDetails | undefined): void {
  if (episode === undefined) return;
  for (const [field, value] of Object.entries(episode)) {
    if (value.trim().length === 0) throw new Error(`Memory episode ${field} must not be empty`);
    validateSafeMemoryText(value);
  }
}

function validateMemoryArrays(
  input: Pick<MemoryInput, 'tags' | 'pathPatterns' | 'taskTypes' | 'operations' | 'phases'>,
): void {
  for (const [field, values] of [
    ['tags', input.tags],
    ['pathPatterns', input.pathPatterns],
    ['taskTypes', input.taskTypes],
    ['operations', input.operations],
    ['phases', input.phases],
  ] as const) {
    if (values === undefined) continue;
    if (values.length > 32) throw new Error(`Memory ${field} exceeds the collection limit`);
    values.forEach((value) => {
      validateSafeMemoryText(value);
    });
  }
}

export function validateSafeMemoryText(value: string): void {
  validateSafeText(value, 'memory text');
}

function validateSafeText(value: string, field: string): void {
  if (value.trim().length === 0) throw new Error(`${field} must not be empty`);
  const matched = DANGEROUS_PATTERNS.find(({ pattern }) => pattern.test(value));
  if (matched) {
    throw new Error(
      `${field} contains unsafe or non-memory content (matched: ${matched.category})`,
    );
  }
}
