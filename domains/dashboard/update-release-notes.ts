import { compareVersions, parseSemver } from '../../platform/version/version.js';

export type ReleaseNotesLanguage = 'zh' | 'en';

const DOCS = 'https://docs.comet.rpamis.com';
const WEBSITE_REPOSITORY = 'https://raw.githubusercontent.com/rpamis/comet-website-docs/master';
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

function formatWebsiteNotes(mdx: string, language: ReleaseNotesLanguage): string {
  const markdown = mdx
    .replace(/^<\/?Accordion(?:Group)?\b[^\n]*$/gmu, '')
    .replace(/\]\(\/((?:zh|en)\/)/gu, `](${DOCS}/$1`);
  return language === 'zh'
    ? markdown.replace(
        /^### ([^\r\n]+)\r?$/gmu,
        (_, name: string) => `### ${CHINESE_HEADINGS[name] ?? name}`,
      )
    : markdown;
}

export async function loadUpdateReleaseNotes(
  currentVersion: string,
  latestVersion: string,
  language: ReleaseNotesLanguage,
): Promise<string | null> {
  const response = await fetch(`${WEBSITE_REPOSITORY}/${language}/changelog/index.mdx`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;

  const source = await response.text();
  const sections = [
    ...source.matchAll(/^<Update\s+label="([^"]+)"[^>]*>\r?\n([\s\S]*?)^<\/Update>[ \t]*\r?$/gmu),
  ]
    .map(([, version, body]) => ({ version, body: formatWebsiteNotes(body, language).trim() }))
    .filter(
      ({ version, body }) =>
        body &&
        parseSemver(version) &&
        compareVersions(version, currentVersion) > 0 &&
        compareVersions(version, latestVersion) <= 0,
    )
    .sort((left, right) => compareVersions(right.version, left.version));

  if (!sections.length || compareVersions(sections[0].version, latestVersion) !== 0) return null;
  return sections.map(({ version, body }) => `## v${version}\n\n${body}`).join('\n\n');
}
