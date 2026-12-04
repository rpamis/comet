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

Comet ajuda os agentes de codificação a transformar requisitos em alterações verificadas e a empacotar trabalhos repetíveis como habilidades reutilizáveis. A configuração do projeto, os documentos de alteração e as evidências de verificação permitem retomar o trabalho entre sessões.

## O que você pode fazer

- Use Native quando o modelo puder escolher como implementar e verificar uma mudança.
- Use Classic quando desejar estágios explícitos de design, implementação e verificação.
- Use Supervisor Change para coordenar tarefas dependentes entre vários agentes e integrar seus resultados.
- Use `/comet-any` para transformar um fluxo de trabalho em um aplicativo de habilidade reutilizável. Use `comet eval` para avaliar habilidades em tarefas reais.
- Abra Comet Dashboard para inspecionar alterações e evidências de verificação, ajustar configurações do projeto e gerenciar memória pessoal e conhecimento do projeto.

## Instalação

Você precisa de Node.js ≥22.16 (22.x) / ≥24, npm/npx e Git.

```bash
npm install -g @rpamis/comet
```

## Início rápido

Execute estes comandos no projeto onde deseja usar o Comet.

```bash
cd your-project
comet init
```

Em seguida, execute `/comet` no seu agente de programação. Na configuração interativa, escolha Native, Classic ou ambos. Use `comet init --workflow classic` para escolher Classic ou `comet init --workflow both` para instalar os dois pontos de entrada.

## Abra o painel

Execute este comando no projeto. Você pode escolher o idioma da interface em Configurações em Aparência.

```bash
comet dashboard
```

## Documentação

- [Site de documentação (inglês e chinês simplificado)](https://docs.comet.rpamis.com/en/quickstart)
- [Contribuindo](../../CONTRIBUTING.md)
- [Relate problemas ou sugira recursos no GitHub.](https://github.com/rpamis/comet/issues)

Comet está disponível em [MIT](../../LICENSE).
