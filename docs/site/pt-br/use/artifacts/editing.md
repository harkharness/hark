---
title: Edição à mão
description: Toda página é sua para mudar no lugar; o que o agente mudou fica marcado até você aceitar.
sidebar:
  order: 2
banner:
  content: "<b>O Hark está em desenvolvimento.</b> A maior parte dos testes até agora foi feita com o CLI do Claude Code no macOS. Usa outro agente ou sistema? <a href=\"/docs/pt-br/build/testing-other-agents-and-oss/\">Ajude a testar.</a>"
source_hash: 5d209b3f9c3d
---

Toda página é da pessoa para editar, e cada edição sua é uma versão que a página aceita na hora: suas próprias edições nunca são algo a revisar.

## Versões e mudanças marcadas

Uma página guarda as versões que você viu: a primeira abertura toma a base, "aceitar" toma o texto atual, voltar mantém o atual em primeiro. Trinta vivem escondidas ao lado da página (`.history/`). O que um agente mudou desde que você aceitou pela última vez fica marcado (células verdes em uma planilha), com *aceitar* e *desfazer tudo* acima.

## Uma planilha

A grade do próprio Hark: abas, uma barra de fórmulas, os valores calculados aqui com um motor pequeno (`SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNTIF`, `SUMIF`, `IF`, `ROUND`, `TODAY`, e seus nomes em português), zero tokens. Um erro que o motor não resolve é nomeado na célula (`#NOME?`, `#CICLO!`, `#DIV/0!`). Ela é editada como uma planilha: um clique seleciona uma célula, arrastar ou Shift estica o bloco, as setas, Tab e Enter andam pela grade, digitar começa a edição (F2 edita o que está lá, duplo clique também) e Delete esvazia o bloco; a barra nomeia o bloco e soma os números dele. Copiar, recortar e colar trocam texto com qualquer outra planilha. Dentro desta, uma fórmula copiada desloca as referências (um `$` prende uma parte, como em `$B$2`), um bloco recortado leva junto o que apontava para ele, e uma célula colada sobre um bloco preenche o bloco. O quadrado no canto de baixo do bloco preenche para baixo ou para a direita; o ponto no canto de cima arrasta o bloco para outro lugar. ⌘Z desfaz a sua última edição e ⇧⌘Z refaz, e cada edição continua sendo uma versão da página. Um comentário pode apontar para um bloco, além de uma célula. A letra de uma coluna abre seu menu (inserir, remover, um formato: dinheiro, porcentagem, inteiro, data, texto); arrastar a letra move a coluna, sua borda redimensiona; o número de uma linha insere ou remove linhas; uma aba renomeia com duplo clique. As fórmulas seguem suas células quando linhas e colunas se movem; uma célula removida deixa `#REF!`. A aba aberta copia como csv com valores.

## Um quadro branco

Notas em um canvas, grupos ao redor e uma linha do tempo. Arraste uma nota (para dentro de um grupo a inclui), duplo clique para editar, adicione notas e grupos, mude cores. Uma nota selecionada oferece "ligar": o próximo clique nomeia o alvo e uma seta é desenhada (clique nela para rotular ou remover). Um grupo renomeia com duplo clique e seu canto redimensiona; a linha do tempo abre um formulário pequeno para adicionar, editar ou remover um marco. Um laço no fundo seleciona notas, e "perguntar sobre a seleção" as leva a um chat como texto.

## Um dashboard

Painéis sobre dados desta máquina: um arquivo csv ou json do projeto, um arquivo sqlite (só leitura, só SELECT) ou um comando do projeto que imprime csv ou json. Os números ficam em cache ao lado da página com o instante em que foram tomados; "atualizar agora" roda todas as fontes, e essa é a única hora em que um comando roda. Uma consulta que você **certifica** é sua: o agente a usa e nunca a reescreve. "Fontes e consultas" mostra cada consulta com sua prévia e deixa você editá-la no lugar, adicionar e remover consultas e fontes. Um lápis em um painel abre seu formulário (título, consulta, gráfico, colunas), com mover e remover; a cadência é um seletor no cabeçalho. "História dos dados" pede ao modelo leve um parágrafo sobre os painéis, que vira uma página filha ou vai para um chat depois de você ler.

## Os slides de uma apresentação

Com scripts ligados, as miniaturas embaixo de uma apresentação mudam a própria apresentação. Cada miniatura tem um menu (o botão dela, ou um clique direito): novo slide depois, duplicar, mover para antes, mover para depois, remover. O mais no fim da faixa, e o da barra, adiciona um slide depois do que está na tela. Arrastar uma miniatura move o slide, e uma linha mostra onde ele vai cair. Um slide novo é uma seção em branco vestida como a vizinha, com um título para trocar; uma cópia ganha ids próprios. Cada mudança toca só aquele slide no arquivo e é uma versão da página, e uma apresentação sempre fica com um slide. Quando o arquivo não tem os mesmos slides que a tela mostra (slides que não são `<section>`, ou um dentro do outro), as miniaturas só navegam: edite a fonte nesse caso. Um comentário ancorado em um slide mantém o número: depois de uma mudança de ordem ele aponta para o slide que agora tem aquele número.

## Palavras editadas no lugar

Com scripts ligados, um duplo clique em um texto de uma apresentação, um design ou um documento html o torna editável bem ali (Esc cancela; Enter fecha um título). O Hark coloca a mudança no arquivo pelo texto antigo do elemento, e se recusa em vez de adivinhar quando esse texto não está no arquivo exatamente uma vez. Um documento markdown edita com a fonte à esquerda e a página renderizada à direita.
