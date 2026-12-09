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

Comet은 코딩 에이전트가 요구 사항을 검증된 변경 사항으로 구현하고 반복 작업을 재사용 가능한 Skill로 정리할 수 있게 해 줍니다. 프로젝트 설정, 변경 문서, 검증 증거를 저장하므로 다른 세션에서도 작업을 이어갈 수 있습니다.

## 당신이 할 수 있는 일

- 모델이 변경 사항을 구현하고 확인하는 방법을 선택할 수 있으면 Native를 사용하세요.
- 명시적인 설계, 구현, 검증 단계를 원할 경우 Classic를 사용하세요.
- 여러 에이전트의 종속 작업을 조정하고 결과를 통합하려면 Supervisor Change를 사용하세요.
- 워크플로를 재사용 가능한 기술 애플리케이션으로 전환하려면 `/comet-any`를 사용합니다. 실제 작업에 대한 기술을 평가하려면 `comet eval`을 사용하세요.
- Comet Dashboard을 열어 변경 사항 및 확인 증거를 검사하고, 프로젝트 설정을 조정하고, 개인 기억과 프로젝트 지식을 관리하세요.

## 설치

Node.js ≥22.16 (22.x) / ≥24, npm/npx 및 Git가 필요합니다.

```bash
npm install -g @rpamis/comet
```

## 빠른 시작

Comet을 사용하려는 프로젝트에서 다음 명령을 실행하세요.

```bash
cd your-project
comet init
```

코딩 에이전트에서 `/comet`를 실행하세요. 대화형 설정에서 Native, Classic 또는 둘 다 선택할 수 있습니다. Classic만 설치하려면 `comet init --workflow classic`, 두 워크플로를 모두 설치하려면 `comet init --workflow both`를 실행하세요.

## 대시보드 열기

프로젝트에서 이 명령을 실행하세요. 설정의 모양 아래에서 인터페이스 언어를 선택할 수 있습니다.

```bash
comet dashboard
```

## 문서

- [설명서 사이트(영어 및 중국어 간체)](https://docs.comet.rpamis.com/en/quickstart)
- [기여](../../CONTRIBUTING.md)
- [GitHub에서 문제를 보고하거나 기능을 제안하세요.](https://github.com/rpamis/comet/issues)

Comet은(는) [MIT](../../LICENSE)에서 사용할 수 있습니다.
