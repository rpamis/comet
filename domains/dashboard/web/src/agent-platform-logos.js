// Filenames follow Comet's stable platform IDs, including windsurf for Devin Desktop.
const assets = import.meta.glob('./agent-platforms/*.{svg,png,ico,jpg}', {
  eager: true,
  query: '?url',
  import: 'default',
});
const logos = new Map(
  Object.entries(assets).map(([path, url]) => [path.split('/').pop().split('.')[0], url]),
);
logos.set('antigravity2', logos.get('antigravity'));
logos.set('trae-cn', logos.get('trae'));

export function platformLogo(platformId) {
  return logos.get(platformId);
}
