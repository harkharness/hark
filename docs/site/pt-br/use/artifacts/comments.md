---
title: Comentários e @hark
description: Um comentário ao lado da página, ancorado a uma célula, uma nota, um slide, uma cena ou uma marcação; @hark o transforma em pedido.
sidebar:
  order: 3
banner:
  content: "<b>O Hark está em desenvolvimento.</b> A maior parte dos testes até agora foi feita com o CLI do Claude Code no macOS. Usa outro agente ou sistema? <a href=\"/docs/pt-br/build/testing-other-agents-and-oss/\">Ajude a testar.</a>"
source_hash: e000abcd51d3
---

"Comentar" abre uma coluna ao lado da página. O que estiver selecionado é a âncora (uma célula, uma nota, um painel, um trecho que você selecionou em um documento ou em uma apresentação; senão, a página inteira), e o comentário fica ao lado da página em `<page>.comments.json`, nunca dentro dela.

Em um motion a âncora é a cena que está na tela, como em "cena 3 «O produto»": pare onde incomoda e comente. A caneta, o retângulo, o texto e a peça ficam desligados em um motion.

## @hark

Um comentário que cita `@hark` é um pedido. "Enviar ao hark" se marca sozinho, o chat em que a página nasceu é o padrão (qualquer chat recente, o chat do Hark ou um novo podem ser escolhidos), e o pedido vai como uma mensagem citando o link da página, a âncora e suas palavras. Quando esse chat escreve a página, o comentário passa a dizer "respondido pelo hark" e a página mostra a versão do agente com aceitar e desfazer, como sempre. Comentários simples continuam seus e nunca entram em um chat.

## A paleta

Uma paleta flutua sob uma apresentação, um design ou um documento html: selecionar, a mão (só em designs), a peça, caneta, retângulo, texto, os comentários e **Conversar**. Caneta, retângulo e texto desenham uma marcação e abrem a coluna de comentários: a marcação é a âncora, em pixels da página, no slide ou na prancha em que está, com as palavras sob ela nomeadas. Marcações são recados para o agente e nunca mudam a página. Marcações abertas continuam desenhadas sobre a página, numeradas como seus comentários.

## Uma peça da página

A ferramenta **peça** comenta em um elemento em vez de um lugar: o botão, o card, o título. A página mostra o que está sob o ponteiro, um clique escolhe, e um segundo clique na mesma peça sobe para a que está em volta. A âncora é o nome da peça, como em "a peça «Checkout › Botão pagar», com o texto «Pagar agora»": os nomes que a página dá às suas partes com `data-part` (o Hark pede aos agentes que deem), e a tag e a sua ordem onde ela não dá nenhum.

Um pedido sobre uma peça vai com o começo do html dela, citado, para o agente achá-la no arquivo. Quando a página muda, o comentário acompanha a peça; uma peça que sumiu continua marcada onde estava, tracejada. A ferramenta funciona com os scripts da página desligados: só o seletor do Hark roda no frame, nunca os scripts da própria página.

**Conversar** põe o link da página, e o que está marcado nela, no campo do chat ao lado da página; na visão completa de artefatos ele pergunta qual chat.
