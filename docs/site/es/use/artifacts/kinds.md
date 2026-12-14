---
title: Siete tipos de página
description: Documentos, presentaciones, diseños, motions, hojas de cálculo, pizarras y dashboards, como archivos planos bajo ~/.hark/artifacts.
sidebar:
  order: 1
banner:
  content: "<b>Hark está en desarrollo.</b> La mayor parte de las pruebas hasta ahora se hizo con el CLI de Claude Code en macOS. ¿Usas otro agente u otro sistema? <a href=\"/docs/es/build/testing-other-agents-and-oss/\">Ayúdanos a probarlo.</a>"
source_hash: 282ba058b8e6
---

**Artefactos** es la documentación de esta máquina: páginas que tú y los agentes escriben, guardadas como un árbol, como una wiki las guarda, un *espacio* por proyecto más uno personal. Una página es un archivo bajo `~/.hark/artifacts/<space>/`; el árbol es un `index.json` a su lado, y un archivo dejado allí a mano se adopta en la raíz en la próxima lectura. Navegar aquí no cuesta tokens.

**Un proyecto puede guardar sus páginas en su propio repositorio.** Por defecto las páginas de un espacio están solo en esta máquina. *Mover al repositorio*, en el espacio de un proyecto en Artefactos, lleva sus páginas y su índice a `docs/hark/` dentro del proyecto: versionadas con el código, leídas por un colega que lo clone, mostradas por su Hark sin nada que configurar, porque que la carpeta exista es la elección. Hark nunca escribe esa carpeta en un repositorio por su cuenta; lo pides tú, por proyecto, y el commit es tuyo. Lo que es de la máquina se queda en la máquina: el historial de edición, la caché de un panel, los comentarios. El espacio personal y lo que escribe el chat del propio Hark siguen en `~/.hark/artifacts`. Las páginas que llegan con un repositorio se leen con las mismas reglas que cualquier otra, y una hoja, un tablero o un panel editado por dos personas es un conflicto de merge de JSON como cualquier otro.

## Los tipos

| Tipo | Archivo | Qué es |
|---|---|---|
| Documento | `.md` | markdown, mostrado como una columna de lectura |
| Presentación | `.html` | una serie de diapositivas en un escenario de 1280×720, con el paginador, la tira de miniaturas, las flechas del teclado y el modo de presentación de Hark |
| Diseño | `.html` | una o varias mesas de trabajo a su propio tamaño sobre un lienzo que se recorre como un mapa |
| Motion | `.html` | escenas en un escenario de 1280×720, cada una con sus segundos, reproducidas por Hark como un video |
| Hoja de cálculo | `.sheet.json` | pestañas de celdas con valores y fórmulas, calculadas por Hark |
| Pizarra | `.board.json` | notas, grupos, flechas y una línea de tiempo; el agente no escribe coordenadas |
| Dashboard | `.dash.json` | paneles sobre datos de esta máquina: un csv, un archivo sqlite, un comando |

Una página html dice lo que es con `<meta name="hark-kind" content="slides">`; sin la etiqueta, una serie de secciones `class="slide"` se lee como presentación. El HTML se muestra en un marco aislado: un documento con los scripts apagados, una presentación o un diseño con sus propios scripts encendidos, un motion solo con el reproductor de Hark; en ambos casos el marco no tiene acceso a Hark.

## El árbol, la galería, la página

- **La columna del árbol** lista cada espacio y cada página. Haz clic en una página para leerla, arrastra una sobre otra para moverla debajo, `+` en una fila crea una hija, `⋯` renombra, cambia el tipo o elimina (eliminar borra el archivo y sus hijas).
- **El inicio de un espacio** es una galería: una pestaña por tipo, mosaicos para crear una página de cada uno, y una tarjeta por página con una miniatura dibujada a partir del propio archivo.
- **Una página** tiene una sola barra: el nombre a la izquierda, las acciones como iconos a la derecha (comentarios, llevar a un chat, fuente, scripts, enlaces, compartir). El nombre es un menú: dónde está la página, el tipo y el último toque, el archivo, el chat donde nació y "mostrar el archivo". **Enlaces**, el panel junto a la página, lista el chat de origen, las páginas hijas y las citas.

## Un diseño, recorrido como un mapa

Arrastrar mueve el lienzo (con la mano, o manteniendo Espacio), el desplazamiento lo mueve, y el pellizco o ⌘ + desplazamiento hace zoom donde está el puntero, del 5% al 400%. La esquina tiene −, +, el zoom (un clic encaja todo en pantalla) y 1:1.

Un diseño puede tener varias pantallas en un solo archivo. Cada sección marcada, `<section data-artboard="Nombre">`, es una mesa de trabajo al tamaño del diseño, o al suyo propio con `data-size="390x844"`. Hark las pone una al lado de la otra, cada una bajo su nombre; un clic en el nombre abre esa mesa sola, donde se edita y se marca, con flechas a la siguiente. El archivo sigue abriéndose en cualquier navegador y versionándose como texto.

## Un motion, reproducido como un video

Un motion es una página html de escenas: cada `<section data-scene="Nombre" data-duration="5">` se muestra durante sus segundos en el escenario de 1280×720, y lo que se mueve dentro de ella es la animación css de la propia página. La página no trae reproductor y sus scripts nunca se ejecutan; el reloj es de Hark.

Bajo el escenario: reproducir y pausar (Espacio), volver al inicio, repetir, el tiempo (`0:11 / 0:30`), "Escena 3 de 6" y una barra para arrastrar. Debajo, una tira con todas las escenas, el nombre y los segundos de cada una; un clic va al comienzo de esa escena, y una escena con un comentario abierto lleva un punto.

**Descargar html** escribe un archivo en `~/.hark/exports` que se reproduce solo en cualquier navegador, en bucle, con un clic para detenerlo.

**Descargar MP4** escribe una película de la página en la misma carpeta: 1280×720, 24 cuadros por segundo, sin sonido. Hark la hace con programas que tu máquina ya tiene y no trae ninguno de los dos: Chrome, Chromium o Edge dibuja los cuadros, sin ventana y sin red, y ffmpeg los une. Cuando falta uno, el botón dice cuál y cómo conseguirlo (`brew install ffmpeg` en macOS, el paquete de tu distribución en Linux). Mientras se hace la película, el botón muestra cuánto lleva, con **Cancelar** al lado; un motion de 30 segundos tarda cerca de un minuto, y una película llega hasta diez minutos.

No hay sonido ni editor de línea de tiempo: para cambiar una escena, coméntala o pídeselo al agente.

## Cómo los agentes escriben páginas

Los agentes escriben páginas a través de `HARK_ARTIFACTS_DIR`, definida en cada worker, y una skill que Hark instala bajo esa carpeta dice qué espacio elegir, cómo nombrar el archivo y qué no hacer nunca. Un `Write` en la carpeta se captura como el origen de la página, así que el árbol sabe qué chat produjo qué página. Una hoja de cálculo, una pizarra o un dashboard son json que el agente puede escribir sin gastar un token en el diseño.

## Llevar una página a un chat

"Llevar a…" en una página ofrece Hark, el chat donde nació, los chats recientes o uno nuevo, y pone el enlace de la página en el campo de ese chat; arrastrar una página sobre un chat en la barra lateral hace lo mismo. Una página también llega a un chat al nombrarla en un mensaje ("…como en el ADR 004"), por su enlace `hark://artifacts/<space>/<page>`, o a través de las salidas de la barra de sesión.

## Compartir

El botón de compartir en una página (y en un chat) entrega algo en esta máquina: un enlace local que reabre Hark justo ahí, la página como markdown o como un solo archivo html en `~/.hark/exports`, el archivo en el Finder. Nada sale de esta máquina; los espacios compartidos son una fase posterior.
