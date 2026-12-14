---
title: Comentarios y @hark
description: Un comentario junto a la página, anclado a una celda, una nota, una diapositiva, una escena o una marca; @hark lo convierte en una petición.
sidebar:
  order: 3
banner:
  content: "<b>Hark está en desarrollo.</b> La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS. ¿Usas otro agente u otro sistema? <a href=\"/docs/es/build/testing-other-agents-and-oss/\">Ayúdanos a probarlo.</a>"
source_hash: e000abcd51d3
---

"Comentar" abre una columna junto a la página. Lo que esté seleccionado es el ancla (una celda, una nota, un panel, un pasaje que seleccionaste en un documento o una presentación; si no, la página entera), y el comentario se guarda junto a la página en `<page>.comments.json`, nunca dentro de ella.

En un motion el ancla es la escena en pantalla, como en "escena 3 «El producto»": detente donde te molesta y comenta. El lápiz, el rectángulo, el texto y la pieza están apagados en un motion.

## @hark

Un comentario que nombra a `@hark` es una petición. "Enviar a hark" se marca solo, el chat donde nació la página es el predeterminado (se puede elegir cualquier chat reciente, el chat de Hark o uno nuevo), y la petición va como un mensaje que nombra el enlace de la página, el ancla y tus palabras. Cuando ese chat escribe la página, el comentario dice "respondido por hark" y la página muestra la versión del agente con aceptar y deshacer, como siempre. Los comentarios simples siguen siendo tuyos y nunca entran en un chat.

## La paleta

Una paleta flota bajo una presentación, un diseño o un documento html: seleccionar, la mano (solo en diseños), la pieza, lápiz, rectángulo, texto, los comentarios y **Conversar**. Lápiz, rectángulo y texto dibujan una marca y abren la columna de comentarios: la marca es el ancla, en píxeles de la página, en la diapositiva o la mesa de trabajo donde está, con las palabras debajo nombradas. Las marcas son notas para el agente y nunca cambian la página. Las marcas abiertas siguen dibujadas sobre la página, numeradas como sus comentarios.

## Una pieza de la página

La herramienta **pieza** comenta sobre un elemento en lugar de un sitio: el botón, la tarjeta, el título. La página muestra lo que hay bajo el puntero, un clic lo elige, y un segundo clic en la misma pieza sube a la que la rodea. El ancla es el nombre de la pieza, como en "la pieza «Checkout › Botón pagar», con el texto «Pagar ahora»": los nombres que la página da a sus partes con `data-part` (Hark pide a los agentes que los pongan), y la etiqueta y su orden donde no da ninguno.

Una petición sobre una pieza va con el comienzo de su html, citado, para que el agente la encuentre en el archivo. Cuando la página cambia, el comentario sigue a su pieza; una pieza que ya no está queda marcada donde estaba, con línea discontinua. La herramienta funciona con los scripts de la página apagados: solo el selector de Hark se ejecuta en el frame, nunca los scripts de la propia página.

**Conversar** pone el enlace de la página, y lo que está marcado en ella, en el campo del chat junto a la página; en la vista completa de artefactos pregunta a qué chat.
