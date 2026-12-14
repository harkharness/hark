---
title: Recetas y páginas hechas a la vista
description: Un comando que lleva su propio guion: preguntas respondidas antes de gastar, la página hecha desde el esqueleto junto al chat, los siguientes pasos como botones.
sidebar:
  order: 4
banner:
  content: "<b>Hark está en desarrollo.</b> La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS. ¿Usas otro agente u otro sistema? <a href=\"/docs/es/build/testing-other-agents-and-oss/\">Ayúdanos a probarlo.</a>"
source_hash: 24811e74f25d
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

## La página mientras se escribe

Con **Claude Code**, la página aparece antes incluso de que la escritura se ejecute. Mientras el agente escribe el archivo, la pestaña dibuja el texto hasta ese punto varias veces por segundo, bajo una barra que dice *Being written*, y después *Written, not saved yet* mientras la escritura espera a ejecutarse o a ser permitida.

- **Es una vista previa.** Nada de ella se guarda. La página en el disco y sus versiones solo cambian cuando la escritura se ejecuta. Un turno que falla o se detiene se lleva la vista previa y deja la página como estaba.
- **La página que ya existe queda a un clic.** *Show the saved page* vuelve a poner en pantalla la guardada mientras el agente escribe encima; *Back to the preview* regresa.
- **Nada en ella se ejecuta.** Los scripts de una página html no se ejecutan en la vista previa, y sus enlaces y botones no hacen nada. Un diseño aparece como html simple hasta que llega, y entonces en su lienzo.
- **Solo texto y html.** Una hoja, un tablero o un panel son datos: la mitad de uno no es nada, así que aparece entero cuando la escritura llega. Lo mismo vale para el cambio que el agente hace trozo a trozo en lugar de escribir el archivo entero.

Los otros agentes no dicen qué están escribiendo hasta que está escrito. Con ellos la página aparece cuando llega cada escritura, desde el esqueleto, como se describe arriba.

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
