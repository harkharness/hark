---
title: Probar otros agentes y sistemas operativos
description: La mayor parte de Hark se probó con Claude Code en macOS. Así puedes ayudar con el resto.
sidebar:
  order: 5
source_hash: 1cf073196d61
---

La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS, Apple Silicon e Intel. Gemini CLI, Codex y los demás agentes ACP corren, y se publican, pero han tenido muchas menos horas. Linux se publica desde la 0.11 (Ubuntu 22.04 o equivalente, x86_64 y arm64) y ha tenido menos horas todavía; Windows es lo siguiente y todavía no es usable. Aquí es donde la ayuda importa más.

## Probar otro agente

1. Instala el CLI del agente e inicia sesión con él en tu terminal primero.
2. Abre Ajustes › Plugins: la tarjeta muestra si Hark lo detectó, la versión frente al registro y lo que el plugin dice que puede hacer.
3. Abre un chat en él ("abre un chat en gemini en webhook"), envía unos turnos, provoca un permiso, deja que un turno ejecute un comando de shell y mira el libro de cuentas.
4. Reporta lo que no coincidió con la documentación: [abre un issue](https://github.com/harkharness/hark/issues) con el agente y su versión, tu sistema operativo y arquitectura, la release de Hark y los diagnósticos de la app ("Reportar un problema" los adjunta, limpiados).

Lo que más queremos saber: si los permisos llegaron como tarjetas, si las píldoras de modelo y esfuerzo hablaron correctamente al agente, si el libro de cuentas mostró tokens y, donde el agente lo reporta, dólares, y si un chat retomado realmente se retomó.

## Probar otro sistema operativo

Los ports se siguen en el repositorio. Linux se publica como `.deb` y AppImage; allí la voz habla por Speech Dispatcher y el modelo de voz corre en la CPU, y `scripts/dev-linux.sh` instala lo que un build necesita en Ubuntu y ejecuta la app. Si usas Hark en otra distro u otro escritorio, di cuál, y qué no se comportó como dice la documentación. Windows todavía no está portado: si puedes compilar desde el código fuente allí, el reporte más útil es lo primero que se rompe, con el log del build.

## Reportar

Cada reporte es público; lee lo que contienen los diagnósticos antes de enviar. Nada sale de tu máquina a través de Hark mismo.
