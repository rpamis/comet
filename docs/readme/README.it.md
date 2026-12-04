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

Comet aiuta gli agenti di codifica a trasformare i requisiti in modifiche verificate e a pacchettizzare il lavoro ripetibile come competenze riutilizzabili. La configurazione del progetto, i documenti di modifica e le prove di verifica ti consentono di riprendere il lavoro tra le sessioni.

## Cosa puoi fare

- Utilizza Native quando il modello può scegliere come implementare e verificare una modifica.
- Utilizza Classic quando desideri fasi di progettazione, implementazione e verifica esplicite.
- Utilizza Supervisor Change per coordinare le attività dipendenti tra più agenti e integrare i loro risultati.
- Utilizza `/comet-any` per trasformare un flusso di lavoro in un'applicazione di competenze riutilizzabile. Utilizza `comet eval` per valutare le competenze su compiti reali.
- Apri Comet Dashboard per esaminare le modifiche e le prove di verifica, modificare le impostazioni del progetto e gestire la memoria personale e la conoscenza del progetto.

## Installazione

Hai bisogno di Node.js ≥22.16 (22.x) / ≥24, npm/npx e Git.

```bash
npm install -g @rpamis/comet
```

## Avvio rapido

Esegui questi comandi dal progetto in cui desideri utilizzare Comet.

```bash
cd your-project
comet init
```

Poi esegui `/comet` nel tuo agente di sviluppo. La configurazione interattiva propone Native, Classic o entrambi. Usa `comet init --workflow classic` per scegliere Classic o `comet init --workflow both` per installare entrambi i flussi di lavoro.

## Apri Dashboard

Esegui questo comando nel progetto. Puoi scegliere la lingua dell'interfaccia in Impostazioni sotto Aspetto.

```bash
comet dashboard
```

## Documentazione

- [Sito di documentazione (inglese e cinese semplificato)](https://docs.comet.rpamis.com/en/quickstart)
- [Contribuire](../../CONTRIBUTING.md)
- [Segnala problemi o suggerisci funzionalità su GitHub.](https://github.com/rpamis/comet/issues)

Comet è disponibile con [MIT](../../LICENSE).
