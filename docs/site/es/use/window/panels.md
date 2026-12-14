---
title: Paneles junto a un chat
description: La terminal, la ventana de archivos, el navegador, el panel de artefactos y una ventana propia.
sidebar:
  order: 2
banner:
  content: "<b>Hark está en desarrollo.</b> La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS. ¿Usas otro agente u otro sistema? <a href=\"/docs/es/build/testing-other-agents-and-oss/\">Ayúdanos a probarlo.</a>"
source_hash: d4e2942d03f0
---

Cada chat tiene un panel lateral, una franja de pestañas a la derecha del chat y de su barra de sesión, como en la app de Claude Code. Una página, un shell, los archivos, el navegador: cada uno se abre como pestaña, y la que está en pantalla tiene toda la altura del panel. Varias páginas quedan abiertas a la vez, y cada shell es una pestaña propia. Un botón en la parte superior del chat muestra y oculta el panel (`⌘.`); sin nada abierto el panel es un lanzador que lista lo que puede abrirse allí, cada elemento con su atajo (`⌘J` una terminal, `⇧⌘F` los archivos, `⇧⌘B` el navegador), y el `+` de la franja es la misma lista en forma de menú. Una pestaña se cierra con su `×` o con el botón central y se arrastra a otro lugar; las flechas de la derecha hacen que el panel ocupe la ventana. Las pestañas pertenecen al chat donde se abrieron: vuelve a un chat y sus páginas y su archivo abierto siguen allí, y otro chat tiene las suyas. Un shell es un proceso, así que no se reabre solo.

El panel también se divide en dos, una mitad encima de la otra, para ver dos cosas a la vez: los archivos sobre una terminal, una página sobre el navegador. El botón a la derecha de la franja envía la pestaña que está en pantalla a la mitad de abajo y, con el panel dividido, lo vuelve a unir; un clic derecho en una pestaña envía esa abajo o la trae de vuelta arriba. La franja sigue siendo una sola: la pestaña que vive abajo lleva una línea bajo su nombre, cada mitad enciende la pestaña que muestra, y un clic en una pestaña la trae a la pantalla en su propia mitad. La línea entre las mitades se arrastra, y cada chat recuerda su división junto con las pestañas. Cerrar la última pestaña de una mitad une el panel.

## El chat

Transcripciones en markdown real: encabezados, tablas, código con resaltado de sintaxis, llamadas a herramientas plegadas, ráfagas de comandos de shell agrupadas. Los entregables aparecen como tarjetas de archivo; los CSV se abren como tablas. Cada llamada a una herramienta privilegiada se muestra como una [tarjeta de permiso](/docs/es/use/window/permissions/) en línea.

## La terminal

Una terminal PTY real, con una pestaña por shell. Un bloque de código en una respuesta ofrece "ejecutar en la terminal" e "insertar en la terminal" (sin ejecutar).

## La ventana de archivos

El árbol del proyecto a la izquierda, pestañas para los archivos abiertos, un editor con guardado (`Cmd+S`). Una ruta en una respuesta se abre allí, en su línea. `Cmd+P` la abre con el filtro listo.

## El navegador

Una página real junto al chat, en un webview propio: su propio origen, cookies e historial, y sin forma de alcanzar a Hark. La barra es de Hark (atrás, adelante, recargar, la dirección, marcar, abrir afuera); la página es la que tú indiques. Una página por ventana, recordada por chat.

**Marcar** convierte los clics en marcas. Con él encendido, un clic en la página marca un elemento, numerado, en lugar de seguir un enlace o pulsar un botón; otro clic lo desmarca. **Añadir a la conversación** pone lo marcado en el campo del chat como texto: la dirección, luego el nombre de cada elemento, sus palabras y el comienzo de su html. Escribes la petición debajo y la envías; nada se envía solo. En macOS, el botón de imagen de al lado lleva también una imagen de la página tal como está, con las marcas, en el mismo borrador. Ir a otra página termina el marcado.

## El panel de artefactos

Una página que el agente escribió, al hacer clic en las salidas de la barra de sesión o en su enlace `hark://` dentro de una respuesta, se abre junto al chat, nunca en su lugar: la página sola, con sus controles de fuente, comentario y "llevar a". El botón de expandir del panel abre la [vista de artefactos](/docs/es/use/artifacts/kinds/) completa con un botón "volver al chat"; cada chat recuerda la página que su panel mostraba.

## Una ventana propia

Un chat se puede separar en una ventana propia (el botón ↗ en la barra de título). Una ventana separada sigue recibiendo las tareas de su proyecto, dictadas o por clic, hasta que se cierra, y muestra el tablero filtrado a ese proyecto.
