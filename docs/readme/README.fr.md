# Comet

<p align="center">
  <a hreflang="zh-CN" href="../../README-zh.md">简体中文</a> ·
  <a hreflang="en" href="../../README.md">English</a> ·
  <a hreflang="fr" href="README.fr.md">Français</a> ·
  <a hreflang="de" href="README.de.md">Deutsch</a> ·
  <a hreflang="hi" href="README.hi.md">हिन्दी</a> ·
  <a hreflang="id" href="README.id.md">Bahasa Indonesia</a> ·
  <a hreflang="it" href="README.it.md">Italiano</a> ·
  <a hreflang="ja" href="README.ja.md">日本語</a> ·
  <a hreflang="ko" href="README.ko.md">한국어</a> ·
  <a hreflang="pt-BR" href="README.pt-BR.md">Português (Brasil)</a> ·
  <a hreflang="es-419" href="README.es-419.md">Español (Latinoamérica)</a> ·
  <a hreflang="es-ES" href="README.es-ES.md">Español (España)</a>
</p>

Comet aide les agents de codage à transformer les exigences en modifications vérifiées et à regrouper le travail reproductible sous forme de compétences réutilisables. La configuration du projet, les documents de modification et les preuves de vérification vous permettent de reprendre le travail au fil des sessions.

## Ce que tu peux faire

- Utilisez Native lorsque le modèle peut choisir comment implémenter et vérifier une modification.
- Utilisez Classic lorsque vous souhaitez des étapes explicites de conception, de mise en œuvre et de vérification.
- Utilisez Supervisor Change pour coordonner les tâches dépendantes sur plusieurs agents et intégrer leurs résultats.
- Utilisez `/comet-any` pour transformer un flux de travail en une application de compétences réutilisable. Utilisez `comet eval` pour évaluer les compétences sur des tâches réelles.
- Ouvrez Comet Dashboard pour inspecter les modifications et les preuves de vérification, ajuster les paramètres du projet et gérer la mémoire personnelle et les connaissances du projet.

## Mise en place

Vous avez besoin de Node.js ≥22.16 (22.x) / ≥24, npm/npx et Git.

```bash
npm install -g @rpamis/comet
```

## Démarrage rapide

Exécutez ces commandes à partir du projet dans lequel vous souhaitez utiliser Comet.

```bash
cd your-project
comet init
```

Exécutez ensuite `/comet` dans votre agent de développement. La configuration interactive propose Native, Classic ou les deux. Pour sélectionner Classic, utilisez `comet init --workflow classic`. Pour installer les deux points d’entrée, utilisez `comet init --workflow both`.

## Ouvrir le tableau de bord

Exécutez cette commande dans le projet. Vous pouvez choisir la langue de l'interface dans Paramètres sous Apparence.

```bash
comet dashboard
```

## Documentation

- [Site de documentation (anglais et chinois simplifié)](https://docs.comet.rpamis.com/en/quickstart)
- [Contribuer](../../CONTRIBUTING.md)
- [Signalez des problèmes ou suggérez des fonctionnalités sur GitHub.](https://github.com/rpamis/comet/issues)

Comet est disponible sous le [MIT](../../LICENSE).
