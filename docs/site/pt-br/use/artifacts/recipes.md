---
title: Receitas e páginas feitas à vista
description: Um comando que leva o próprio roteiro: perguntas respondidas antes de qualquer gasto, a página feita do esqueleto ao lado do chat, os próximos passos como botões.
sidebar:
  order: 4
banner:
  content: "<b>O Hark está em desenvolvimento.</b> A maior parte dos testes até agora foi feita com o CLI do Claude Code no macOS. Usa outro agente ou sistema? <a href=\"/docs/pt-br/build/testing-other-agents-and-oss/\">Ajude a testar.</a>"
source_hash: 0586030fa05c
---

Uma **receita** é um comando que leva o próprio roteiro. `/design`, `/slides`, `/doc`, `/sheet` e `/motion` vêm com o Hark e ficam no topo da paleta do `/` em qualquer chat. Uma receita faz uma página, e você vê a página sendo feita.

## O que acontece quando você chama uma

Digite `/design o onboarding do primeiro endpoint` em um chat. Antes de o agente gastar qualquer coisa:

- **As perguntas.** Uma receita pode perguntar (um tamanho, uma fidelidade, um formato). O que o seu pedido já diz não é perguntado; o resto aparece como um pequeno formulário no chat. Responda o que quiser e aperte *Começar*: as respostas vão abaixo do pedido, uma por linha. Pergunta em branco é pergunta que o agente decide.
- **A aba.** Uma aba abre ao lado do chat com o nome do comando e diz o que o agente está fazendo. Quando o primeiro arquivo chega, essa aba vira a página.

Depois o agente trabalha à vista:

- **O esqueleto primeiro.** A primeira escrita é o plano: todas as pranchas, slides, seções ou abas no lugar, marcadas como *por fazer*.
- **Uma parte por escrita.** Cada escrita preenche uma parte e tira a marca dela, então a página cresce na sua frente.
- **O que ele está fazendo.** Um chip sobre a página diz *planejando*, *escrevendo*, *salvando*. São os eventos do próprio turno, nunca um palpite por tempo.

Uma receita não pergunta antes de começar. O que ela teve de decidir, diz no fim.

## O relatório, e opções como botões

A resposta termina com um relatório curto: o que foi feito, o que é inventado (dados, nomes, números) e o que não foi conferido. Abaixo dele, os próximos passos são **botões**. Um clique envia aquela opção como a sua próxima mensagem; você sempre pode digitar outra coisa. Opções sob uma resposta antiga continuam visíveis e não fazem nada.

Um botão é sempre só palavras: um agente não consegue oferecer um que rode um comando ou responda a uma permissão.

## Páginas abrem ao lado do chat

Qualquer página que o agente de um chat escreve ganha uma aba ao lado desse chat, com receita ou sem. Ela não toma a tela de um terminal ou de um arquivo em uso, e não abre um painel que você fechou.

## As suas receitas

Uma receita é um arquivo markdown em `~/.hark/recipes/`, um por comando. As suas têm o mesmo peso das do Hark, e uma com o mesmo nome substitui a do Hark.

```markdown
---
comando: semanal
tipo: doc
descrição: A nota da semana para o time
partes: seções
perguntas:
  - Público: [O time, A diretoria]
---
Leia o board e os commits da última semana. Uma seção por projeto:
o que saiu, o que está em andamento, o que está em risco.
```

| Chave | O que é |
|---|---|
| `comando` | o nome depois do `/`: minúsculas, dígitos e `-`, até 32 |
| `tipo` | o tipo de página que ela faz (`doc`, `slides`, `design`, `sheet`), para o ícone da aba |
| `descrição` | uma linha, mostrada na paleta |
| `partes` | do que a página é feita (`seções`, `slides`), usado na regra do esqueleto |
| `perguntas` | até seis, cada uma `- Rótulo: [opção, opção]` com duas a seis opções |

As chaves também podem ser escritas em inglês (`command`, `kind`, `description`, `parts`, `questions`). O texto abaixo do cabeçalho é o roteiro: o que o agente deve fazer, nas suas palavras. O Hark acrescenta as regras que toda receita segue (uma página, o esqueleto primeiro, uma parte por escrita, o relatório e as opções).

Um nome a que o Hark ou o CLI já respondem (`modo`, `rename`, `board`, `usage`, `compact`, `clear`) é recusado. Um arquivo que não é uma receita é citado no chat com o motivo, e os outros carregam. As receitas são lidas quando a janela abre e quando ela volta para a frente.

O roteiro chega ao agente como instruções, com as suas permissões: leia uma receita que você não escreveu antes de usar. O Hark carrega receitas só dessa pasta, nunca de um projeto.
