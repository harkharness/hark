---
title: Painéis ao lado de um chat
description: O terminal, a janela de arquivos, o navegador, o painel de artefato e uma janela separada.
sidebar:
  order: 2
banner:
  content: "<b>O Hark está em desenvolvimento.</b> A maior parte dos testes até agora foi feita com o CLI do Claude Code no macOS. Usa outro agente ou sistema? <a href=\"/docs/pt-br/build/testing-other-agents-and-oss/\">Ajude a testar.</a>"
source_hash: d4e2942d03f0
---

Cada chat tem um painel lateral, uma faixa de abas à direita do chat e da sua barra de sessão, como no app do Claude Code. Uma página, um shell, os arquivos, o navegador: cada um abre como aba, e a que está na tela tem a altura inteira do painel. Várias páginas ficam abertas lado a lado, e cada shell é uma aba própria. Um botão no topo do chat mostra e esconde o painel (`⌘.`); sem nada aberto o painel é um lançador que lista o que pode abrir ali, cada item com seu atalho (`⌘J` um terminal, `⇧⌘F` os arquivos, `⇧⌘B` o navegador), e o `+` da faixa é a mesma lista em forma de menu. Uma aba fecha no `×` ou com o botão do meio e arrasta para outro lugar; as setas à direita fazem o painel tomar a janela. As abas pertencem ao chat em que foram abertas: volte a um chat e suas páginas e seu arquivo aberto estão lá, e outro chat tem as suas. Um shell é um processo, então não é reaberto sozinho.

O painel também se divide em dois, uma metade acima da outra, para ver duas coisas ao mesmo tempo: os arquivos sobre um terminal, uma página sobre o navegador. O botão à direita da faixa manda a aba que está na tela para a metade de baixo e, com o painel dividido, junta tudo de novo; um clique direito numa aba manda aquela para baixo ou a traz de volta para cima. A faixa continua uma só: a aba que mora embaixo ganha uma linha sob o nome, cada metade acende a aba que mostra, e um clique numa aba a traz para a tela na sua própria metade. A linha entre as metades arrasta, e cada chat lembra a sua divisão junto com as abas. Fechar a última aba de uma metade junta o painel.

## O chat

Transcrições em markdown de verdade: títulos, tabelas, código com realce de sintaxe, chamadas de ferramenta dobradas, rajadas de comandos de shell agrupadas. Entregas aparecem como cartões de arquivo; CSVs abrem como tabelas. Toda chamada de ferramenta privilegiada é renderizada como um [cartão de permissão](/docs/pt-br/use/window/permissions/) inline.

## O terminal

Um terminal PTY de verdade, com uma aba por shell. Um bloco de código em uma resposta oferece "rodar no terminal" e "inserir no terminal" (sem rodar).

## A janela de arquivos

A árvore do projeto à esquerda, abas para os arquivos abertos, um editor com salvar (`Cmd+S`). Um caminho em uma resposta abre ali, na linha. `Cmd+P` abre a janela com o filtro pronto.

## O navegador

Uma página de verdade ao lado do chat, em uma webview própria: sua própria origem, cookies e histórico, e nenhum caminho para alcançar o Hark. A barra é do Hark (voltar, avançar, recarregar, o endereço, marcar, abrir fora); a página é o que você apontar. Uma página por janela, lembrada por chat.

**Marcar** transforma cliques em marcações. Com ele ligado, um clique na página marca um elemento, numerado, em vez de seguir um link ou apertar um botão; outro clique desmarca. **Adicionar à conversa** põe o que está marcado no campo do chat como texto: o endereço, depois o nome de cada elemento, suas palavras e o começo do seu html. Você escreve o pedido embaixo e envia; nada é enviado sozinho. No macOS, o botão de imagem ao lado leva junto uma imagem da página como ela está, com as marcas, no mesmo rascunho. Ir para outra página encerra a marcação.

## O painel de artefato

Uma página que o agente escreveu, clicada nas saídas da barra de sessão ou pelo seu link `hark://` em uma resposta, abre ao lado do chat, nunca no lugar dele: só a página, com seus controles de fonte, comentário e "levar para". O botão de expandir do painel abre a [visão de artefatos](/docs/pt-br/use/artifacts/kinds/) completa com um botão "voltar ao chat"; cada chat lembra a página que seu painel mostrou.

## Uma janela própria

Um chat pode ser destacado em uma janela própria (o botão ↗ na barra de título). Uma janela destacada continua recebendo as tarefas do seu projeto, faladas ou clicadas, até ser fechada, e mostra o quadro filtrado para esse projeto.
