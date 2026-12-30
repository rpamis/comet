import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readRepositoryLayout, resolveRepositoryPath } from '../lib/repository-layout.mjs';
import { renderDashboardMcpHtml } from './build-dashboard-mcp.mjs';

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function writeJson(file, value) {
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
}

function qualifyPluginSkills(content, language) {
  const heading = language === 'zh' ? '## ZCode 插件中的 Skill' : '## Skills in the ZCode plugin';
  const guidance =
    language === 'zh'
      ? '使用 Skill 工具加载此插件提供的 Comet Skill 时，在名称前加 `comet:`，例如 `comet:comet-native`。保留 CLI 参数、流程名称及第三方 Skill 的原名称。'
      : 'When loading a Comet skill provided by this plugin through the Skill tool, prefix its name with `comet:`, for example `comet:comet-native`. Keep CLI arguments, workflow names, and external skill names unchanged.';
  const canonical = content.replaceAll('\r\n', '\n');
  const frontmatterEnd = canonical.indexOf('\n---\n', 4);
  if (frontmatterEnd === -1)
    throw new Error('Comet Skill frontmatter is missing its closing delimiter');
  const body = frontmatterEnd + '\n---\n'.length;
  return `${canonical.slice(0, body)}\n${heading}\n\n${guidance}\n\n${canonical.slice(body).trimStart()}`;
}

async function copyPluginSkills({ pluginRoot, assets, roots, language }) {
  for (const relative of [...assets.skills, ...assets.internalSkills]) {
    const target = path.join(pluginRoot, 'skills', relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    let sourceLanguage = language;
    const read = (id) => fs.readFile(resolveRepositoryPath(`${roots[id]}/${relative}`));
    const bytes = await read(language).catch(async (error) => {
      if (error.code !== 'ENOENT' || language === 'en') throw error;
      sourceLanguage = 'en';
      return read(sourceLanguage);
    });
    const content = relative.endsWith('/SKILL.md')
      ? qualifyPluginSkills(bytes.toString('utf8'), sourceLanguage)
      : bytes;
    await fs.writeFile(target, content);
  }
}

export async function buildZcodePlugin({ outputRoot, language = 'zh' } = {}) {
  if (!['zh', 'en'].includes(language)) throw new Error(`Unsupported plugin language: ${language}`);
  const layout = readRepositoryLayout();
  const assets = await readJson(resolveRepositoryPath(layout.manifestPath));
  const { version } = await readJson(resolveRepositoryPath('package.json'));
  if (assets.version !== version) throw new Error('Comet package and asset versions must match');

  const root = path.resolve(
    outputRoot ?? resolveRepositoryPath(`dist/zcode-plugin/${version}-${language}`),
  );
  const templateRoot = resolveRepositoryPath('plugin/zcode');
  const pluginRoot = path.join(root, 'plugins/comet');
  const dist = path.join(pluginRoot, 'dist');
  await fs.mkdir(path.dirname(pluginRoot), { recursive: true });
  await fs.mkdir(pluginRoot);
  await fs.mkdir(path.join(pluginRoot, '.zcode-plugin'));
  await fs.mkdir(dist);

  const entry = path.join(templateRoot, '.zcode-plugin/plugin.json');
  const manifest = await readJson(entry);
  manifest.version = version;
  await writeJson(path.join(pluginRoot, '.zcode-plugin/plugin.json'), manifest);
  for (const directory of ['commands', 'hooks']) {
    await fs.cp(path.join(templateRoot, directory), path.join(pluginRoot, directory), {
      recursive: true,
    });
  }
  await fs.copyFile(path.join(templateRoot, 'README.md'), path.join(pluginRoot, 'README.md'));
  await fs.copyFile(resolveRepositoryPath('LICENSE'), path.join(pluginRoot, 'LICENSE'));
  await copyPluginSkills({ pluginRoot, assets, roots: layout.skillsRoots, language });

  await build({
    entryPoints: [path.join(templateRoot, 'mcp-server-entry.ts')],
    outfile: path.join(dist, 'server.mjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    minify: true,
    define: { __COMET_VERSION__: JSON.stringify(version) },
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
  });
  const { outputFiles } = await build({
    entryPoints: [path.join(templateRoot, 'web/panel.jsx')],
    outfile: path.join(dist, 'panel.js'),
    write: false,
    bundle: true,
    target: 'es2022',
    format: 'esm',
    minify: true,
    jsx: 'automatic',
    define: { __COMET_VERSION__: JSON.stringify(version), 'process.env.NODE_ENV': '"production"' },
  });
  const template = await fs.readFile(path.join(templateRoot, 'web/panel.html'), 'utf8');
  const tokens = await fs.readFile(
    resolveRepositoryPath('domains/dashboard/web/src/dashboard-glass-tokens.css'),
    'utf8',
  );
  const css = tokens + (await fs.readFile(path.join(templateRoot, 'web/panel.css'), 'utf8'));
  const html = renderDashboardMcpHtml(template, outputFiles[0].text, css);
  if (Buffer.byteLength(html) > 4 * 1024 * 1024)
    throw new Error('ZCode MCP App exceeds the 4 MiB HTML resource limit');
  await fs.writeFile(path.join(dist, 'panel.html'), html);

  await writeJson(path.join(root, 'marketplace.json'), {
    name: 'comet-zcode',
    description: 'Comet for ZCode Desktop',
    plugins: [
      {
        name: 'comet',
        source: './plugins/comet',
        version,
        category: 'developer-tools',
        displayName: 'Comet',
        icon: 'https://raw.githubusercontent.com/rpamis/comet/master/plugin/codex/icon.png',
        description: manifest.description,
      },
    ],
  });
  return { pluginRoot, marketplaceRoot: root, version, language };
}

async function main(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const [argument, value] = args.slice(index, index + 2);
    if (!['--output-root', '--language'].includes(argument) || !value || value.startsWith('--')) {
      throw new Error('Usage: build-zcode-plugin [--output-root <directory>] [--language zh|en]');
    }
    options[argument === '--output-root' ? 'outputRoot' : 'language'] = value;
  }
  process.stdout.write(`${JSON.stringify(await buildZcodePlugin(options), null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
