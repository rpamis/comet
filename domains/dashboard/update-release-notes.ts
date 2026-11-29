import { compareVersions, parseSemver } from '../../platform/version/version.js';

export type ReleaseNotesLanguage = 'zh' | 'en';

const REPOSITORY = 'https://raw.githubusercontent.com/rpamis/comet';
const DOCS = 'https://docs.comet.rpamis.com';
const LAST_WEBSITE_RELEASE = '0.5.7';
// The website changelog is the original source for Chinese releases through 0.5.7.
const WEBSITE_CHANGELOG =
  'https://raw.githubusercontent.com/rpamis/comet-website-docs/d1b21636ad5769553e9227c995ade8e8c8d52d8e/zh/changelog/index.mdx';
const CHINESE_HEADINGS: Record<string, string> = {
  Added: '新增',
  Changed: '变更',
  Fixed: '修复',
  Removed: '移除',
  Security: '安全',
  Tests: '测试',
  'CLI Commands': '命令行',
  Docs: '文档',
  Engineering: '工程',
  'New Contributors': '新贡献者',
  'Skill Reliability': 'Skill 可靠性',
};

async function fetchChangelog(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Changelog request failed (${response.status})`);
  return response.text();
}

function websiteChangelogToMarkdown(mdx: string): string {
  return mdx
    .replace(/^<Update label="([^"]+)" description="([^"]+)".*>\r?$/gmu, '## 更新内容 [$1] - $2')
    .replace(/^<\/?(?:Accordion(?:Group)?|Update)\b[^\n]*$/gmu, '')
    .replace(/^### ([^\r\n]+)\r?$/gmu, (_, name: string) => `### ${CHINESE_HEADINGS[name] ?? name}`)
    .replace(/\]\(\/zh\//gu, `](${DOCS}/zh/`);
}

export async function loadUpdateReleaseNotes(
  currentVersion: string,
  latestVersion: string,
  language: ReleaseNotesLanguage,
  gitHead?: string,
): Promise<string | null> {
  // npm can expose the release before its GitHub tag is created.
  const ref = gitHead ?? latestVersion;
  const sources: Promise<string>[] = [];
  if (language === 'zh' && compareVersions(currentVersion, LAST_WEBSITE_RELEASE) < 0) {
    sources.push(fetchChangelog(WEBSITE_CHANGELOG).then(websiteChangelogToMarkdown));
  }
  if (language === 'en' || compareVersions(latestVersion, LAST_WEBSITE_RELEASE) > 0) {
    const file = language === 'zh' ? 'docs/CHANGELOG.zh.md' : 'CHANGELOG.md';
    sources.push(fetchChangelog(`${REPOSITORY}/${ref}/${file}`));
  }

  const sections = (await Promise.all(sources))
    .flatMap((source) => [
      ...source.matchAll(
        /^## (?:What's Changed|更新内容) \[([^\]]+)\][^\r\n]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gmu,
      ),
    ])
    .map(([, version, body]) => ({ version, body: body.trim() }))
    .filter(
      ({ version, body }) =>
        body &&
        parseSemver(version) &&
        compareVersions(version, currentVersion) > 0 &&
        compareVersions(version, latestVersion) <= 0,
    )
    .sort((left, right) => compareVersions(right.version, left.version));

  if (!sections.length || compareVersions(sections[0].version, latestVersion) !== 0) return null;
  return sections
    .map(
      ({ version, body }) =>
        `## v${version}\n\n${body.replace(/\]\(docs\//gu, `](https://github.com/rpamis/comet/blob/${ref}/docs/`)}`,
    )
    .join('\n\n');
}
