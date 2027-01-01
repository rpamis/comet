import { asString, fields, record } from './agent-rpc.js';
import type { AgentPublicEvent, AgentResource, AgentFileChange } from './transport.js';
import { redactCommandOutput } from '../process/redact-command-output.js';

// Protocols can deliver structured fields, JSON in strings, shell flags or HTTP headers.
export function redactAgentText(value: string): string {
  // Handle quoted values before shell-style arguments, including JSON embedded
  // in a tool result string. Keep delimiters and non-sensitive fields intact.
  const clean = value
    .replace(
      /((?:authorization|cookie|password|passwd|token|secret|api[-_]?key|private[-_]?key|credentials?|signature)(?:\\?["'])?[ \t]*[:=][ \t]*|(?<![\w-])--(?:[\w-]+[-_])?(?:token|password|passwd|secret|api[-_]?key|private[-_]?key|credentials?|signature)[ \t]+)(\\"[^\r\n]*?\\"|"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*')/giu,
      (_, key: string, quoted: string) => {
        const quote = quoted.startsWith('\\"') ? '\\"' : quoted[0];
        return key + quote + '[redacted]' + quote;
      },
    )
    .replace(/((?:authorization|cookie)["']?[ \t]*[:=][ \t]*)(?!["'\s])[^\r\n]+/giu, '$1[redacted]')
    .replace(
      /((?:token|password|passwd|secret|api[-_]?key|private[-_]?key|credentials?|signature)["']?[ \t]*[=:][ \t]*|(?<![\w-])--(?:[\w-]+[-_])?(?:token|password|passwd|secret|api[-_]?key|private[-_]?key|credentials?|signature)[ \t]+)[^\s"',}]+/giu,
      '$1[redacted]',
    );
  return redactCommandOutput(clean);
}

// Only diagnostic content is filtered. Identifiers, message text and binary payloads
// must remain usable for protocol replies, exact transcripts and attachment previews.
export function protectAgentPreview<T extends { type: string }>(event: T): T {
  if (!['tool', 'resource', 'turn-diff', 'terminal'].includes(event.type)) return event;
  return JSON.parse(
    JSON.stringify(event, (key, value) =>
      typeof value === 'string' &&
      [
        'command',
        'cwd',
        'input',
        'output',
        'title',
        'detail',
        'path',
        'oldText',
        'newText',
        'diff',
        'text',
        'name',
        'uri',
        'message',
        'reason',
      ].includes(key)
        ? redactAgentText(value)
        : value,
    ),
  );
}

// Keep presentation fields only. Transport envelopes, credentials and private model reasoning stay private.
export function preview(value: unknown, limit = 16384): string | undefined {
  if (value == null) return;
  const text =
    typeof value === 'string'
      ? value
      : JSON.stringify(
          value,
          (key, entry) =>
            /(?:authorization|cookie|password|passwd|token|secret|api[_-]?key|private[_-]?key|credentials?|signature|thinking|reasoning|^data|^blob|^env|^environment)$/i.test(
              key,
            ) || ['thinking', 'redacted_thinking', 'reasoning'].includes(entry?.type)
              ? '[redacted]'
              : typeof entry === 'string'
                ? redactAgentText(entry)
                : entry,
          2,
        );
  if (!text) return;
  const clean = redactAgentText(text);
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean;
}

export function resource(block: Record<string, unknown>): AgentResource | undefined {
  const embedded = record(block.resource);
  const uri = preview(asString(embedded.uri) ?? asString(block.uri), 2048);
  const mimeType = asString(embedded.mimeType) ?? asString(block.mimeType);
  const name = preview(asString(block.name) ?? asString(block.title), 512) ?? uri ?? mimeType;
  if (!name) return;
  const data = asString(block.data) ?? asString(embedded.blob);
  const text = asString(embedded.text);
  const image =
    data &&
    mimeType &&
    /^image\/(png|jpeg|webp)$/.test(mimeType) &&
    data.length <= 5592408 &&
    /^[a-zA-Z0-9+/]+=*$/u.test(data)
      ? 'data:' + mimeType + ';base64,' + data
      : undefined;
  return {
    name,
    uri,
    mimeType,
    image,
    text: preview(text),
    truncated: Boolean((text && text.length > 16384) || (data && !image)),
  };
}

export function planEvent(value: unknown, planId?: string): AgentPublicEvent {
  return {
    type: 'plan',
    planId,
    entries: fields(value).flatMap((item) => {
      const content = preview(asString(item.content) ?? asString(item.step), 2048);
      if (!content) return [];
      const status =
        item.status === 'completed'
          ? 'completed'
          : item.status === 'in_progress' || item.status === 'inProgress'
            ? 'in_progress'
            : 'pending';
      return [{ content, status, priority: asString(item.priority) }];
    }),
  };
}

export function commandEvent(update: Record<string, unknown>): AgentPublicEvent {
  return {
    type: 'commands',
    commands: fields(update.availableCommands).flatMap((item) => {
      const name = asString(item.name);
      return name && !/[\s/]/u.test(name)
        ? [
            {
              name,
              description: preview(asString(item.description), 512),
              hint: preview(asString(record(item.input).hint), 256),
            },
          ]
        : [];
    }),
  };
}

type Tool = Extract<AgentPublicEvent, { type: 'tool' }>;
export function toolFields(input: unknown, output?: unknown): Partial<Tool> {
  const args = record(input);
  const command = preview(asString(args.command) ?? asString(args.cmd), 4096);
  const cwd = preview(asString(args.cwd) ?? asString(args.workdir), 1024);
  const path = preview(
    asString(args.file_path) ?? asString(args.path) ?? asString(args.filePath),
    2048,
  );
  const result = record(output);
  const exitCode = result.exitCode ?? result.exit_code;
  const resources = fields(Array.isArray(output) ? output : result.content).flatMap((part) => {
    if (!['image', 'resource', 'resource_link', 'audio'].includes(String(part.type))) return [];
    const source = record(part.source);
    const item = resource(part.source ? { mimeType: source.media_type, data: source.data } : part);
    return item ? [item] : [];
  });
  const inputText = preview(input),
    outputText = preview(output);
  const truncated = (inputText?.length ?? 0) > 16384 || (outputText?.length ?? 0) > 16384;
  return {
    ...(resources.length && { resources }),
    ...(truncated && { truncated: true }),
    ...(command && { command }),
    ...(cwd && { cwd }),
    ...(path && { locations: [{ path }] }),
    ...(input != null && { input: inputText }),
    ...(output != null && { output: outputText }),
    ...(typeof exitCode === 'number' && { exitCode }),
  };
}

export interface AcpToolState {
  status?: Tool['status'];
  content?: AgentResource[];
  raw?: readonly AgentResource[];
}

export function acpTool(
  update: Record<string, unknown>,
  toolId: string,
  state: AcpToolState,
): Tool {
  const status =
    update.status === 'completed' || update.status === 'failed'
      ? update.status
      : update.status === 'pending' || update.status === 'in_progress'
        ? 'running'
        : (state.status ?? 'running');
  state.status = status;
  const title = preview(asString(update.title), 1024);
  const kind = asString(update.kind);
  const locations = fields(update.locations).flatMap((loc) => {
    const path = preview(asString(loc.path), 2048);
    return path ? [{ path, line: typeof loc.line === 'number' ? loc.line : undefined }] : [];
  });
  const changes: AgentFileChange[] = [];
  const contentResources: AgentResource[] = [];
  const details: string[] = [];
  for (const part of fields(update.content)) {
    if (part.type === 'diff' && typeof part.path === 'string') {
      const oldText = typeof part.oldText === 'string' ? part.oldText : '';
      const newText = typeof part.newText === 'string' ? part.newText : '';
      changes.push({
        path: preview(part.path, 2048) ?? '',
        oldText: preview(oldText, 65536) ?? '',
        newText: preview(newText, 65536) ?? '',
        truncated: oldText.length > 65536 || newText.length > 65536,
      });
    } else if (part.type === 'content') {
      const content = record(part.content);
      if (content.type === 'text' && typeof content.text === 'string') details.push(content.text);
      else {
        const item = resource(content);
        if (item) contentResources.push(item);
      }
    } else if (part.type === 'terminal' && typeof part.terminalId === 'string')
      details.push(part.terminalId);
  }
  const raw = toolFields(update.rawInput, update.rawOutput);
  if (Array.isArray(update.content)) state.content = contentResources;
  if ('rawOutput' in update) state.raw = raw.resources ?? [];
  const resources = [...(state.content ?? [])];
  // A tool can return the same image in both its UI content and raw MCP result.
  for (const item of state.raw ?? []) {
    if (
      !resources.some((other) =>
        item.image
          ? other.image === item.image
          : other.uri === item.uri &&
            other.name === item.name &&
            other.text === item.text &&
            other.mimeType === item.mimeType &&
            !other.image,
      )
    )
      resources.push(item);
  }
  return {
    type: 'tool',
    toolId,
    status,
    ...(update.status != null && { pending: update.status === 'pending' }),
    ...(title && { title }),
    ...(kind && { kind }),
    ...raw,
    ...((Array.isArray(update.content) || 'rawOutput' in update) && { resources }),
    ...(Array.isArray(update.locations) && { locations }),
    ...(Array.isArray(update.content) && {
      changes,
      detail: preview(details.join('\n')),
    }),
  };
}
