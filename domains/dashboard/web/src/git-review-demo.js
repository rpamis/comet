// Demo code never requests a local project or a Git object.
const changes = {
  'domains/dashboard/web/index.html': {
    before:
      '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <title>Dashboard</title>\n  </head>\n  <body>\n    <div id="app"></div>\n  </body>\n</html>\n',
    after:
      '<!doctype html>\n<html lang="zh-CN">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>Comet Dashboard</title>\n  </head>\n  <body>\n    <main id="app"></main>\n    <script type="module" src="./src/main.jsx"></script>\n  </body>\n</html>\n',
  },
  'domains/dashboard/web/styles.css': {
    before: '.workspace {\n  display: grid;\n  gap: 12px;\n  grid-template-columns: 1fr 2fr;\n}\n',
    after:
      '.workspace {\n  display: grid;\n  gap: 18px;\n  grid-template-columns: 320px minmax(0, 1fr) 320px;\n}\n',
  },
  'domains/dashboard/collector.ts': {
    before: '',
    after:
      "import { collectGitSnapshot } from './git.js';\n\nexport async function collectOverview(root: string) {\n  const git = await collectGitSnapshot(root);\n  return { git, dirtyFiles: git.dirtyFiles };\n}\n",
  },
};
const history = {
  '8f3a2c1': [
    'domains/dashboard/collector.ts',
    'const git = await collectGitSnapshot(root);\nconst changes = await collectChanges(root);\n',
    'const [git, changes] = await Promise.all([\n  collectGitSnapshot(root),\n  collectChanges(root),\n]);\n',
  ],
  '2bd9e0a': [
    'domains/dashboard/web/stepper.jsx',
    '',
    'export function Stepper({ steps }) {\n  return <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>;\n}\n',
  ],
  c4f1a80: [
    'domains/dashboard/verify.ts',
    'return report.result;\n',
    "return report?.result ?? 'pending';\n",
  ],
  '9a02d7d': ['docs/openspec/changes/README.md', '', '# Changes\n'],
};
export function demoPreview(commit, path) {
  if (!commit) return changes[path];
  const [name, before, after] = history[commit] ?? [
    'domains/dashboard/collector.ts',
    'return { changes };\n',
    'return { changes, summary };\n',
  ];
  return path
    ? { before, after }
    : { files: [{ path: name, status: before ? 'M' : 'A' }], total: 1 };
}
