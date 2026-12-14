---
title: Recetas y páginas hechas a la vista
description: Un comando que lleva su propio guion: preguntas respondidas antes de gastar, la página hecha desde el esqueleto junto al chat, los siguientes pasos como botones.
sidebar:
  order: 4
banner:
  content: "<b>Hark está en desarrollo.</b> La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS. ¿Usas otro agente u otro sistema? <a href=\"/docs/es/build/testing-other-agents-and-oss/\">Ayúdanos a probarlo.</a>"
source_hash: 0586030fa05c
---

Una **receta** es un comando que lleva su propio guion. `/design`, `/slides`, `/doc`, `/sheet` y `/motion` vienen con Hark y están al principio de la paleta de `/` en cualquier chat. Una receta hace una página, y tú ves cómo se hace.

## Qué pasa cuando llamas una

Escribe `/design el onboarding del primer endpoint` en un chat. Antes de que el agente gaste nada:

- **Las preguntas.** Una receta puede preguntar (un tamaño, una fidelidad, un formato). Lo que tu pedido ya dice no se pregunta; el resto aparece como un pequeño formulario en el chat. Responde lo que quieras y pulsa *Start*: las respuestas van debajo del pedido, una por línea. Una pregunta en blanco es una que decide el agente.
- **La pestaña.** Se abre una pestaña junto al chat con el nombre del comando, y dice qué está haciendo el agente. Cuando llega el primer archivo, esa pestaña se convierte en la página.

Después el agente trabaja a la vista:

- **El esqueleto primero.** La primera escritura es el plan: todas las mesas de trabajo, diapositivas, secciones o pestañas en su sitio, marcadas como *por hacer*.
- **Una parte por escritura.** Cada escritura rellena una parte y le quita la marca, así que la página crece delante de ti.
- **Qué está haciendo.** Una etiqueta sobre la página dice *planificando*, *escribiendo*, *guardando*. Son los eventos del propio turno, nunca una suposición por tiempo.

Una receta no pregunta antes de empezar. Lo que tuvo que decidir, lo dice al final.

## El informe, y opciones como botones

La respuesta termina con un informe corto: qué se hizo, qué es inventado (datos, nombres, números) y qué no se comprobó. Debajo, los siguientes pasos son **botones**. Un clic envía esa opción como tu siguiente mensaje; siempre puedes escribir otra cosa. Las opciones bajo una respuesta antigua siguen visibles y no hacen nada.

Un botón es siempre solo palabras: un agente no puede ofrecer uno que ejecute un comando o responda a un permiso.

## Las páginas se abren junto al chat

Cualquier página que escribe el agente de un chat recibe una pestaña junto a ese chat, con receta o sin ella. No le quita la pantalla a una terminal o a un archivo en uso, y no abre un panel que cerraste.

## Tus propias recetas

Una receta es un archivo markdown en `~/.hark/recipes/`, uno por comando. Las tuyas pesan lo mismo que las de Hark, y una con el mismo nombre sustituye a la de Hark.

```markdown
---
command: semanal
kind: doc
description: La nota de la semana para el equipo
parts: secciones
questions:
  - Público: [El equipo, La dirección]
---
Lee el tablero y los commits de la última semana. Una sección por
proyecto: qué salió, qué está en curso, qué está en riesgo.
```

| Clave | Qué es |
|---|---|
| `command` | el nombre después de `/`: minúsculas, dígitos y `-`, hasta 32 |
| `kind` | el tipo de página que hace (`doc`, `slides`, `design`, `sheet`), para el icono de la pestaña |
| `description` | una línea, mostrada en la paleta |
| `parts` | de qué está hecha la página (`secciones`, `slides`), usado en la regla del esqueleto |
| `questions` | hasta seis, cada una `- Etiqueta: [opción, opción]` con dos a seis opciones |

Las claves también se pueden escribir en portugués (`comando`, `tipo`, `descrição`, `partes`, `perguntas`). El texto bajo la cabecera es el guion: qué debe hacer el agente, con tus palabras. Hark añade las reglas que sigue toda receta (una página, el esqueleto primero, una parte por escritura, el informe y sus opciones).

Un nombre al que Hark o el CLI ya responden (`modo`, `rename`, `board`, `usage`, `compact`, `clear`) se rechaza. Un archivo que no es una receta se nombra en el chat con el motivo, y los demás se cargan. Las recetas se leen cuando la ventana se abre y cuando vuelve al frente.

El guion llega al agente como instrucciones, con tus permisos: lee una receta que no escribiste antes de usarla. Hark carga recetas solo de esa carpeta, nunca de un proyecto.
