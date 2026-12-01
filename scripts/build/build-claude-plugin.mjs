#!/usr/bin/env node

import { build as bundle } from 'esbuild';
import { build as buildWeb } from 'vite';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRepositoryLayout, resolveRepositoryPath } from '../lib/repository-layout.mjs';

const templateRoot = resolveRepositoryPath('plugin/claude');
const readJson = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

async function copyFile(from, to) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.copyFile(from, to);
}

function platformSkill(markdown, relative, language, version, nodeRange, names) {
  const english = /(Use the Skill tool to load the )`?([a-z-]+)`?( skill\b)/gu;
  const chinese = /(使用 Skill 工具加载 )`?([a-z-]+)`?( 技能| skill\b)/gu;
  const slash = /(^|[`\s(])\/([a-z-]+)(?=[`\s),;.!?:]|$)/gmu;
  const qualify = (match, before, name, after) =>
    names.has(name) ? before + '`comet:' + name + '`' + after : match;
  let qualified = markdown
    .replace(english, qualify)
    .replace(chinese, qualify)
    .replace(slash, (match, before, name) => (names.has(name) ? before + '/comet:' + name : match));
  if (!relative.endsWith('/SKILL.md')) return qualified;

  const ids = [...names].map((name) => '`' + name + '`').join(', ');
  const routing =
    language === 'zh'
      ? `Claude Code 插件的内置 Skill ID 包括 ${ids}。当工作流入口或 \`agent.continuation.skill\` 要求加载某个 Skill 时，先去掉返回 ID 开头的可选 \`/\`，然后将以上 ID 作为 \`comet:<id>\` 调用。给用户展示的斜杠命令是 \`/comet:<id>\`。CLI 参数和 Runtime 数据使用原始 ID，第三方 Skill 沿用原名称。`
      : `This Claude Code plugin bundles the Skill IDs ${ids}. When workflow resolution or \`agent.continuation.skill\` calls for loading a Skill, strip any leading \`/\` before looking up the ID. Invoke these bundled Skills as \`comet:<id>\` and show users the slash command \`/comet:<id>\`. Keep the original IDs in CLI arguments and Runtime data. Use third-party Skills by their own names.`;
  const instructions = [routing];
  if (relative === 'comet/SKILL.md') {
    // The entry bullets label the IDs returned by the CLI. Only their Skill tool targets are namespaced.
    qualified = qualified.replace(
      /(^[ \t]*- )`\/comet:(comet-native|comet-classic)`(?=[ \t]*→)/gmu,
      (_match, before, name) => before + '`' + name + '`',
    );
    instructions.push(
      language === 'zh'
        ? `先在当前项目运行 \`node --version\` 和 \`comet --version\`。本插件需要 Node.js \`${nodeRange}\` 和同版 Comet CLI \`${version}\`。Node.js 缺失或版本不兼容时，提示从 https://nodejs.org/ 安装匹配版本。Comet CLI 缺失或版本不匹配时，给出安装命令 \`npm install -g @rpamis/comet@${version}\`。如果终端可以运行而桌面会话找不到命令，请检查桌面进程的 PATH 并重新打开会话。等环境可用后继续。`
        : `First run \`node --version\` and \`comet --version\` in the current project. The plugin requires Node.js \`${nodeRange}\` and the matching Comet CLI \`${version}\`. For missing or unsupported Node.js, direct the user to https://nodejs.org/. For a missing or mismatched Comet CLI, provide \`npm install -g @rpamis/comet@${version}\`. If the commands work in a separate terminal only, check the desktop process's PATH and reopen the Code session. Continue once both are available.`,
    );
  }
  return qualified.replace(
    /^(# [^\r\n]+)(\r?\n){2}/mu,
    (_section, heading) => heading + '\n\n' + instructions.join('\n\n') + '\n\n',
  );
}

export async function buildClaudePlugin({ outputRoot, language = 'zh' } = {}) {
  if (!['zh', 'en'].includes(language)) throw new Error(`Unsupported plugin language: ${language}`);
  const layout = readRepositoryLayout();
  const pkg = await readJson(resolveRepositoryPath('package.json'));
  const assets = await readJson(resolveRepositoryPath(layout.manifestPath));
  if (pkg.version !== assets.version) {
    throw new Error('Comet package and asset manifest versions must match before packaging');
  }
  const manifest = {
    ...(await readJson(path.join(templateRoot, 'plugin.json'))),
    version: pkg.version,
  };
  const marketplaceRoot = path.resolve(
    outputRoot ?? resolveRepositoryPath(`dist/claude-plugin/${manifest.version}-${language}`),
  );
  const pluginRoot = path.join(marketplaceRoot, manifest.name);
  const marketplacePath = path.join(marketplaceRoot, '.claude-plugin/marketplace.json');
  await fs.mkdir(marketplaceRoot, { recursive: true });
  await fs.access(marketplacePath).then(
    () => {
      throw new Error(`Plugin output already exists: ${marketplacePath}`);
    },
    (error) => {
      if (error.code !== 'ENOENT') throw error;
    },
  );
  await fs.mkdir(pluginRoot);
  const localizedRoot = resolveRepositoryPath(layout.skillsRoots[language]);
  const fallbackRoot = resolveRepositoryPath(layout.skillsRoots.en);
  const names = new Set(
    assets.skills
      .filter((relative) => relative.endsWith('/SKILL.md'))
      .map((relative) => relative.split('/')[0]),
  );
  for (const relative of [...assets.skills, ...assets.internalSkills]) {
    let from = path.join(localizedRoot, relative);
    try {
      await fs.access(from);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      from = path.join(fallbackRoot, relative);
    }
    const to = path.join(pluginRoot, 'skills', relative);
    if (relative.endsWith('.md')) {
      const markdown = await fs.readFile(from, 'utf8');
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.writeFile(
        to,
        platformSkill(markdown, relative, language, pkg.version, pkg.engines.node, names),
      );
    } else {
      await copyFile(from, to);
    }
  }

  await copyFile(
    resolveRepositoryPath(layout.codexPlugin.icon),
    path.join(pluginRoot, manifest.icon),
  );
  await writeJson(path.join(pluginRoot, '.claude-plugin/plugin.json'), manifest);
  for (const [source, target] of [
    ['hooks/hooks.json', 'hooks/hooks.json'],
    ['mcp.json', '.mcp.json'],
    [`dashboard.${language}.md`, 'commands/dashboard.md'],
    [language === 'zh' ? 'README.md' : 'README.en.md', 'README.md'],
  ]) {
    await copyFile(path.join(templateRoot, source), path.join(pluginRoot, target));
  }
  await copyFile(resolveRepositoryPath('LICENSE'), path.join(pluginRoot, 'LICENSE'));

  await bundle({
    absWorkingDir: resolveRepositoryPath('.'),
    entryPoints: ['plugin/claude/dashboard-mcp-server-entry.ts'],
    outfile: path.join(pluginRoot, 'server/dashboard.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    define: { __COMET_VERSION__: JSON.stringify(manifest.version) },
    banner: {
      js: "import { createRequire as __cometCreateRequire } from 'node:module'; const require = __cometCreateRequire(import.meta.url);",
    },
  });
  await buildWeb({
    configFile: resolveRepositoryPath('domains/dashboard/web/vite.config.mjs'),
    logLevel: 'silent',
    build: { outDir: path.join(pluginRoot, 'server/web'), emptyOutDir: true },
  });
  // Write the listing after every component exists, so installation never points at a partial package.
  await writeJson(marketplacePath, {
    name: 'comet-market',
    owner: { name: 'rpamis' },
    description: manifest.description,
    plugins: [{ name: manifest.name, source: './comet', version: manifest.version }],
  });
  return { marketplaceRoot, pluginRoot, marketplacePath, version: manifest.version, language };
}

async function main(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (
      !['--output-root', '--language'].includes(argument) ||
      !args[index + 1] ||
      args[index + 1].startsWith('--')
    ) {
      throw new Error('Usage: build-claude-plugin [--output-root <directory>] [--language zh|en]');
    }
    options[argument === '--output-root' ? 'outputRoot' : 'language'] = args[++index];
  }
  process.stdout.write(JSON.stringify(await buildClaudePlugin(options), null, 2) + '\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  });
}
