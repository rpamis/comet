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

Comet は、コーディングエージェントが要件から検証済みの変更を作り、繰り返し行う作業を再利用できる Skill にまとめるためのツールです。プロジェクト設定、変更文書、検証の証拠を保存するため、別のセッションでも作業を再開できます。

## できること

- モデルが変更を実装および検証する方法を選択できる場合は、Native を使用します。
- 明示的な設計、実装、検証の段階が必要な場合は、Classic を使用します。
- Supervisor Change を使用して、複数のエージェント間で依存するタスクを調整し、その結果を統合します。
- `/comet-any` を使用して、ワークフローを再利用可能なスキル アプリケーションに変換します。実際のタスクに関するスキルを評価するには、`comet eval` を使用します。
- Comet Dashboard を開いて、変更と検証証拠を検査し、プロジェクト設定を調整し、個人の記憶とプロジェクトの知識を管理します。

## インストール

Node.js ≥22.16 (22.x) / ≥24、npm/npx、および Git が必要です。

```bash
npm install -g @rpamis/comet
```

## クイックスタート

Comet を使用するプロジェクトからこれらのコマンドを実行します。

```bash
cd your-project
comet init
```

続いて、コーディングエージェントで `/comet` を実行します。対話形式のセットアップでは、Native、Classic、または両方を選べます。Classic を選ぶには `comet init --workflow classic`、両方を有効にするには `comet init --workflow both` を使用します。

## ダッシュボードを開く

プロジェクト内でこのコマンドを実行します。インターフェース言語は、「外観」の「設定」で選択できます。

```bash
comet dashboard
```

## ドキュメント

- [ドキュメント サイト (英語および簡体字中国語)](https://docs.comet.rpamis.com/en/quickstart)
- [貢献する](../../CONTRIBUTING.md)
- [GitHub で問題を報告したり、機能を提案したりできます。](https://github.com/rpamis/comet/issues)

Comet は [MIT](../../LICENSE) で使用できます。
