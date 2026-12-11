import { PLATFORMS } from '../install/platforms.js';

export interface AgentConnectionCandidate {
  readonly protocol: string;
  readonly source: string;
  readonly nextStep: string;
}

const acpRegistry = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
const acp = (entry: string, nextStep = 'Verify the exact CLI, account, and tool permissions.') => ({
  protocol: `ACP (${entry})`,
  source: acpRegistry,
  nextStep,
});
const candidate = (protocol: string, source: string, nextStep: string) => ({
  protocol,
  source,
  nextStep,
});

interface CandidateEntry {
  readonly command?: string;
  readonly distribution?: string;
  readonly candidate: AgentConnectionCandidate;
  readonly unavailable?: boolean;
}

const candidates: Readonly<Record<string, CandidateEntry>> = {
  claude: {
    command: 'claude',
    distribution: '@anthropic-ai/claude-code',
    candidate: candidate(
      'Claude Agent SDK / ACP bridge',
      'https://code.claude.com/docs/en/agent-sdk/user-input',
      'Verify the SDK or the separate ACP bridge and permission callbacks against Claude Code.',
    ),
  },
  cursor: {
    command: 'cursor-agent',
    distribution: 'Cursor Agent CLI',
    candidate: acp(
      'cursor',
      'Install or identify the Agent CLI separately from the Cursor editor launcher and verify ACP.',
    ),
  },
  codex: {
    command: 'codex',
    distribution: '@openai/codex',
    candidate: candidate(
      'Codex app-server',
      'https://developers.openai.com/codex/app-server/',
      'Verify any additional approval and managed-write capabilities before enabling them.',
    ),
  },
  opencode: {
    command: 'opencode',
    distribution: 'opencode-ai',
    candidate: candidate(
      'OpenCode ACP',
      'https://opencode.ai/docs/acp/',
      'Verify a read-only execution boundary. OpenCode Agent configuration can override global tool permissions.',
    ),
  },
  windsurf: {
    candidate: acp(
      'devin',
      'Confirm the Devin ACP endpoint actually controls the registered Desktop product.',
    ),
  },
  cline: { command: 'cline', distribution: 'Cline CLI', candidate: acp('cline') },
  roocode: {
    unavailable: true,
    candidate: candidate(
      'Legacy local bridge',
      'https://github.com/RooCodeInc/Roo-Code-Docs/blob/main/docs/sunset.md',
      'Upstream has announced service shutdown. Verify an independently working legacy bridge if available.',
    ),
  },
  continue: {
    command: 'cn',
    distribution: 'Continue CLI',
    candidate: candidate(
      'Headless CLI',
      'https://docs.continue.dev/cli/headless-mode',
      'Verify machine-readable output, permissions, and whether native follow-up is available.',
    ),
  },
  'github-copilot': {
    command: 'copilot',
    distribution: 'GitHub Copilot CLI',
    candidate: acp('github-copilot-cli'),
  },
  gemini: { command: 'gemini', distribution: '@google/gemini-cli', candidate: acp('gemini') },
  grok: {
    command: 'grok',
    distribution: 'Grok CLI',
    candidate: acp(
      'grok-build',
      'Confirm Grok Build corresponds to the local Grok CLI distribution.',
    ),
  },
  'amazon-q': {
    command: 'q',
    distribution: 'Amazon Q Developer CLI',
    candidate: candidate(
      'Legacy CLI',
      'https://github.com/aws/amazon-q-developer-cli',
      'Upstream directs CLI users to Kiro. Verify the remaining legacy Q endpoint independently.',
    ),
  },
  qwen: {
    command: 'qwen',
    distribution: '@qwen-code/qwen-code',
    candidate: acp(
      'qwen-code',
      'Confirm the installed version has the documented ACP interface and enforceable execution scope.',
    ),
  },
  kilocode: { command: 'kilo', distribution: 'Kilo CLI', candidate: acp('kilo') },
  auggie: { command: 'auggie', distribution: 'Augment CLI', candidate: acp('auggie') },
  kiro: { command: 'kiro-cli', distribution: 'Kiro CLI', candidate: acp('kiro') },
  kimicode: { command: 'kimi', distribution: 'Kimi Code CLI', candidate: acp('kimi-code') },
  'minimax-code': {
    command: 'minimax-code',
    distribution: 'MiniMax Code',
    candidate: acp('minimax-code'),
  },
  lingma: {
    candidate: candidate(
      'Legacy Lingma / Qoder CN',
      'https://help.aliyun.com/zh/lingma/notice-of-legacy-lingma-model-list-freeze-and-model-retirement',
      'Confirm the separate identity and usable entry point for legacy Lingma.',
    ),
  },
  junie: { command: 'junie', distribution: 'Junie CLI', candidate: acp('junie') },
  codebuddy: {
    command: 'codebuddy',
    distribution: '@tencent-ai/codebuddy-code',
    candidate: candidate(
      'CodeBuddy ACP',
      'https://www.codebuddy.ai/docs/cli/cli-reference',
      'Sign in with the CodeBuddy CLI, then verify a real prompt and an enforceable read-only mode.',
    ),
  },
  workbuddy: {
    candidate: candidate(
      'Headless CLI / SDK',
      'https://www.workbuddy.ai/docs/cli/headless',
      'Identify the WorkBuddy edition and account domain before using a CodeBuddy-compatible endpoint.',
    ),
  },
  costrict: {
    command: 'cs',
    distribution: 'CoStrict CLI',
    candidate: candidate(
      'ACP',
      'https://docs.costrict.ai/en/cli/config/acp',
      'Verify the local CoStrict CLI ACP version and permission handling.',
    ),
  },
  crush: {
    command: 'crush',
    distribution: 'Charm Crush',
    candidate: candidate(
      'Headless CLI',
      'https://github.com/charmbracelet/crush',
      'Verify non-interactive execution, structured output, and follow-up.',
    ),
  },
  factory: { command: 'droid', distribution: 'Factory Droid CLI', candidate: acp('factory-droid') },
  iflow: {
    unavailable: true,
    candidate: candidate(
      'Legacy local CLI',
      'https://github.com/iflow-ai/iflow-cli',
      'Upstream has announced service shutdown. Verify any independently working local release if available.',
    ),
  },
  pi: {
    command: 'pi',
    distribution: 'Pi CLI',
    candidate: acp(
      'pi-acp',
      'Verify the separately distributed ACP bridge against the installed Pi release.',
    ),
  },
  'prime-agent': {
    command: 'prime-agent',
    distribution: 'Prime Agent CLI',
    candidate: candidate(
      'ACP candidate',
      'https://github.com/PrimeIntellect-ai/prime-agent/issues/620',
      'Confirm a released executable exposes the documented ACP interface.',
    ),
  },
  'oh-my-pi': {
    command: 'omp',
    distribution: 'Oh My Pi CLI',
    candidate: candidate(
      'Oh My Pi RPC',
      'https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md',
      'Verify its own RPC and permissions using the installed distribution.',
    ),
  },
  qoder: { command: 'qodercli', distribution: 'Qoder CLI', candidate: acp('qoder') },
  antigravity: {
    command: 'agy',
    distribution: 'Antigravity CLI',
    candidate: acp(
      'antigravity-acp',
      'Identify the release and account generation before associating this bridge with Antigravity.',
    ),
  },
  antigravity2: {
    candidate: acp(
      'antigravity-acp',
      'Verify the 2.0 executable and endpoint separately from the first generation.',
    ),
  },
  bob: {
    command: 'bob',
    distribution: 'Bob Shell',
    candidate: acp(
      'bob',
      'Confirm this name and endpoint refer to the registered Bob Shell product.',
    ),
  },
  forgecode: {
    command: 'forge',
    distribution: 'ForgeCode CLI',
    candidate: candidate(
      'Headless CLI',
      'https://github.com/tailcallhq/forgecode',
      'Verify machine-readable events and whether tools can be scoped.',
    ),
  },
  trae: {
    candidate: candidate(
      'International CLI / ACP candidate',
      'https://docs.trae.cn/cli_agent-client-protocol',
      'Verify a separately released international interface; the linked documentation covers China.',
    ),
  },
  'trae-cn': {
    command: 'traecli',
    distribution: 'Trae CN CLI',
    candidate: candidate(
      'China CLI ACP',
      'https://docs.trae.cn/cli_agent-client-protocol',
      'Verify the China release, credential domain, and tool permissions.',
    ),
  },
  zcode: {
    command: 'zcode',
    distribution: 'ZCode CLI',
    candidate: candidate(
      'Non-interactive CLI',
      'https://github.com/zai-org/ZCode/blob/main/README.en.md',
      'Verify structured events and permissions for the installed edition.',
    ),
  },
  mimocode: {
    command: 'mimocode',
    distribution: 'MiMo-Code CLI',
    candidate: candidate(
      'CLI interface unconfirmed',
      'https://github.com/XiaomiMiMo/MiMo-Code',
      'Verify a public machine interface for the released Agent CLI.',
    ),
  },
  dsh: {
    command: 'dsh',
    distribution: 'DeepSeek Harness',
    candidate: candidate(
      'Structured headless CLI',
      'https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cli-help.md',
      'Verify the installed CLI, JSON output, and native session reference before exposing a connection.',
    ),
  },
};

export const agentPlatforms = PLATFORMS.map(({ id: platformId, name }) => ({
  platformId,
  name,
  ...candidates[platformId],
  candidate: candidates[platformId]?.candidate ?? {
    protocol: 'Unconfirmed',
    source: 'https://github.com/rpamis/comet/issues/629',
    nextStep: 'Identify a public connection interface for this platform.',
  },
}));
