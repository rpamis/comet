// Filenames follow Comet's stable platform IDs, including windsurf for Devin Desktop.
// Use product artwork independent of the CLI name. Sources for the product-specific overrides:
// Gemini: @lobehub/icons-static-svg 1.102.0, icons/gemini-color.svg
// IBM Bob: https://bob.ibm.com/icon.svg?v=1
// Amazon Q: https://marketplace.visualstudio.com/items?itemName=AmazonWebServices.amazon-q-vscode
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
