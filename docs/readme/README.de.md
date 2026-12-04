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

Comet hilft Coding-Agenten, Anforderungen in geprüfte Änderungen umzusetzen und wiederkehrende Abläufe als wiederverwendbare Skills zu verpacken. Projektkonfiguration, Änderungsdokumente und Prüfnachweise ermöglichen es, die Arbeit in einer neuen Sitzung fortzusetzen.

## Was Sie tun können

- Verwenden Sie Native, wenn das Modell auswählen kann, wie eine Änderung implementiert und überprüft werden soll.
- Verwenden Sie Classic, wenn Sie explizite Entwurfs-, Implementierungs- und Überprüfungsphasen wünschen.
- Verwenden Sie Supervisor Change, um abhängige Aufgaben über mehrere Agenten hinweg zu koordinieren und deren Ergebnisse zu integrieren.
- Verwenden Sie `/comet-any`, um einen Workflow in eine wiederverwendbare Skill-Anwendung umzuwandeln. Verwenden Sie `comet eval`, um Fähigkeiten bei realen Aufgaben zu bewerten.
- Öffnen Sie Comet Dashboard, um Änderungen und Verifizierungsnachweise zu prüfen, Projekteinstellungen anzupassen und den persönlichen Speicher und das Projektwissen zu verwalten.

## Installation

Sie benötigen Node.js ≥22.16 (22.x) / ≥24, npm/npx und Git.

```bash
npm install -g @rpamis/comet
```

## Schnellstart

Führen Sie diese Befehle in dem Projekt aus, in dem Sie Comet verwenden möchten.

```bash
cd your-project
comet init
```

Rufen Sie anschließend `/comet` in Ihrem Coding-Agenten auf. Die interaktive Einrichtung bietet Native, Classic oder beide Workflows an. Wählen Sie Classic mit `comet init --workflow classic` oder richten Sie beide Einstiege mit `comet init --workflow both` ein.

## Öffnen Sie das Dashboard

Führen Sie diesen Befehl im Projekt aus. Sie können die Sprache der Benutzeroberfläche in den Einstellungen unter „Darstellung“ auswählen.

```bash
comet dashboard
```

## Dokumentation

- [Dokumentationsseite (Englisch und vereinfachtes Chinesisch)](https://docs.comet.rpamis.com/en/quickstart)
- [Mitwirken](../../CONTRIBUTING.md)
- [Melden Sie Probleme oder schlagen Sie Funktionen auf GitHub vor.](https://github.com/rpamis/comet/issues)

Comet ist unter [MIT](../../LICENSE) verfügbar.
