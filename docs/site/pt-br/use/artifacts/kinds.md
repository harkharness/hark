---
title: Sete tipos de página
description: Documentos, apresentações, designs, motions, planilhas, quadros brancos e dashboards, como arquivos simples em ~/.hark/artifacts.
sidebar:
  order: 1
banner:
  content: "<b>O Hark está em desenvolvimento.</b> A maior parte dos testes até agora foi feita com o CLI do Claude Code no macOS. Usa outro agente ou sistema? <a href=\"/docs/pt-br/build/testing-other-agents-and-oss/\">Ajude a testar.</a>"
source_hash: 282ba058b8e6
---

**Artefatos** é a documentação desta máquina: páginas que você e os agentes escrevem, guardadas em uma árvore como uma wiki guarda as suas, um *espaço* por projeto mais um pessoal. Uma página é um arquivo em `~/.hark/artifacts/<space>/`; a árvore é um `index.json` ao lado, e um arquivo largado ali à mão é adotado na raiz na próxima leitura. Nada aqui custa tokens para navegar.

**Um projeto pode guardar as páginas no próprio repositório.** Por padrão as páginas de um espaço ficam só nesta máquina. *Mover para o repositório*, no espaço de um projeto em Artefatos, leva as páginas e o índice delas para `docs/hark/` dentro do projeto: versionadas com o código, lidas por um colega que clonar, mostradas pelo Hark dele sem nada para configurar, porque a pasta existir é a escolha. O Hark nunca escreve essa pasta em um repositório por conta própria; você pede, por projeto, e o commit é seu. O que é da máquina fica na máquina: o histórico de edição, o cache de um painel, os comentários. O espaço pessoal e o que o chat do próprio Hark escreve continuam em `~/.hark/artifacts`. Páginas que chegam com um repositório são lidas pelas mesmas regras de qualquer outra, e uma planilha, um quadro ou um painel editado por duas pessoas é um conflito de merge de JSON como qualquer outro.

## Os tipos

| Tipo | Arquivo | O que é |
|---|---|---|
| Documento | `.md` | markdown, renderizado como uma coluna de leitura |
| Apresentação | `.html` | uma sequência de slides em um palco de 1280×720, com o paginador, a tira de miniaturas, as setas e o modo de apresentação do Hark |
| Design | `.html` | uma ou várias pranchas no seu próprio tamanho em uma tela percorrida como um mapa |
| Motion | `.html` | cenas em um palco de 1280×720, cada uma com seus segundos, tocadas pelo Hark como um vídeo |
| Planilha | `.sheet.json` | abas de células com valores e fórmulas, calculadas pelo Hark |
| Quadro branco | `.board.json` | notas, grupos, setas e uma linha do tempo; o agente não escreve coordenadas |
| Dashboard | `.dash.json` | painéis sobre dados desta máquina: um csv, um arquivo sqlite, um comando |

Uma página html diz o que é com `<meta name="hark-kind" content="slides">`; sem a tag, uma sequência de seções `class="slide"` é lida como apresentação. HTML renderiza em um frame isolado: um documento com scripts desligados, uma apresentação ou um design com seus próprios scripts ligados, um motion só com o player do Hark; de um jeito ou de outro, o frame não tem acesso ao Hark.

## A árvore, a galeria, a página

- **A coluna da árvore** lista todos os espaços e páginas. Clique em uma página para ler, arraste uma sobre outra para movê-la para baixo dela, `+` em uma linha cria um filho, `⋯` renomeia, muda o tipo ou remove (remover apaga o arquivo e seus filhos).
- **A home de um espaço** é uma galeria: uma aba por tipo, blocos para criar uma página de cada, e um cartão por página com uma miniatura desenhada a partir do próprio arquivo.
- **Uma página** tem uma barra só: o nome à esquerda, as ações como ícones à direita (comentários, levar para um chat, fonte, scripts, links, compartilhar). O nome é um menu: onde a página está, o tipo e o último toque, o arquivo, o chat em que nasceu e "mostrar o arquivo". **Links**, o painel ao lado da página, lista o chat de origem, as páginas filhas e as citações.

## Um design, percorrido como um mapa

Arrastar move a tela (com a mão, ou segurando Espaço), a rolagem move, e a pinça ou ⌘ + rolagem dá zoom onde está o ponteiro, de 5% a 400%. O canto tem −, +, o zoom (um clique encaixa tudo na tela) e 1:1.

Um design pode ter várias telas em um arquivo só. Cada seção marcada, `<section data-artboard="Nome">`, é uma prancha no tamanho do design, ou no seu próprio com `data-size="390x844"`. O Hark põe todas lado a lado, cada uma sob o seu nome; um clique no nome abre aquela prancha sozinha, onde ela é editada e marcada, com setas para a próxima. O arquivo continua abrindo em qualquer navegador e versionando como texto.

## Um motion, tocado como um vídeo

Um motion é uma página html de cenas: cada `<section data-scene="Nome" data-duration="5">` aparece pelos seus segundos no palco de 1280×720, e o que se move dentro dela é a animação css da própria página. A página não traz player e os scripts dela nunca rodam; o relógio é do Hark.

Embaixo do palco: tocar e pausar (Espaço), voltar ao início, repetir, o tempo (`0:11 / 0:30`), "Cena 3 de 6" e uma barra para arrastar. Embaixo disso, uma faixa com todas as cenas, o nome e os segundos de cada uma; um clique vai ao começo daquela cena, e uma cena com comentário aberto tem um ponto.

**Baixar html** grava um arquivo em `~/.hark/exports` que toca sozinho em qualquer navegador, em laço, com um clique para segurar.

**Baixar MP4** grava um filme da página na mesma pasta: 1280×720, 24 quadros por segundo, sem som. O Hark faz o filme com programas que a sua máquina já tem e não traz nenhum dos dois: o Chrome, o Chromium ou o Edge desenha os quadros, sem janela e sem rede, e o ffmpeg junta tudo. Quando falta um deles, o botão diz qual e como conseguir (`brew install ffmpeg` no macOS, o pacote da sua distribuição no Linux). Enquanto o filme é feito, o botão mostra em que ponto está, com **Cancelar** ao lado; um motion de 30 segundos leva cerca de um minuto, e um filme vai até dez minutos.

Não há som nem editor de linha do tempo: para mudar uma cena, comente nela ou peça ao agente.

## Como os agentes escrevem páginas

Os agentes escrevem páginas por `HARK_ARTIFACTS_DIR`, definida em todo worker, e uma skill que o Hark instala nessa pasta diz qual espaço escolher, como nomear o arquivo e o que nunca fazer. Um `Write` na pasta é capturado como a origem da página, então a árvore sabe qual chat produziu qual página. Uma planilha, um quadro branco ou um dashboard é json que o agente escreve sem gastar um token com layout.

## Levar uma página a um chat

"Levar para…" em uma página oferece o Hark, o chat em que ela nasceu, chats recentes ou um novo, e coloca o link da página no campo desse chat; arrastar uma página para um chat na barra lateral faz o mesmo. Uma página também chega a um chat quando é citada em uma mensagem ("…como na ADR 004"), pelo seu link `hark://artifacts/<space>/<page>`, ou pelas saídas da barra de sessão.

## Compartilhar

O botão de compartilhar em uma página (e em um chat) entrega algo nesta máquina: um link local que reabre o Hark bem ali, a página como markdown ou como um único arquivo html em `~/.hark/exports`, o arquivo no Finder. Nada sai desta máquina; espaços compartilhados são uma fase posterior.
