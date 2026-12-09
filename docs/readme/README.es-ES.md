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

Comet ayuda a los agentes de programación a convertir requisitos en cambios verificados y a empaquetar tareas repetitivas como Skills reutilizables. La configuración del proyecto, los documentos de cambio y las pruebas de verificación permiten retomar el trabajo entre sesiones.

## que puedes hacer

- Utilice Native cuando el modelo pueda elegir cómo implementar y verificar un cambio.
- Utilice Classic cuando desee etapas explícitas de diseño, implementación y verificación.
- Utilice Supervisor Change para coordinar tareas dependientes entre varios agentes e integrar sus resultados.
- Utilice `/comet-any` para convertir un flujo de trabajo en una aplicación de habilidades reutilizable. Utilice `comet eval` para evaluar habilidades en tareas reales.
- Abra Comet Dashboard para inspeccionar cambios y evidencia de verificación, ajustar la configuración del proyecto y administrar la memoria personal y el conocimiento del proyecto.

## Instalación

Necesitas Node.js ≥22.16 (22.x) / ≥24, npm/npx y Git.

```bash
npm install -g @rpamis/comet
```

## Inicio rápido

Ejecute estos comandos desde el proyecto en el que desea utilizar Comet.

```bash
cd your-project
comet init
```

A continuación, ejecuta `/comet` en tu agente de programación. La configuración interactiva permite elegir Native, Classic o ambos. Usa `comet init --workflow classic` para seleccionar Classic o `comet init --workflow both` para instalar los dos puntos de entrada.

## Abrir panel

Ejecute este comando en el proyecto. Puede elegir el idioma de la interfaz en Configuración en Apariencia.

```bash
comet dashboard
```

## Documentación

- [Sitio de documentación (inglés y chino simplificado)](https://docs.comet.rpamis.com/en/quickstart)
- [Contribuyendo](../../CONTRIBUTING.md)
- [Informar problemas o sugerir funciones en GitHub.](https://github.com/rpamis/comet/issues)

Comet está disponible en [MIT](../../LICENSE).
