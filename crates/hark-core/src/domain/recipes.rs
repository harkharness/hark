//! Recipes: a command that carries its own script. `/design checkout`
//! is the person's words; what makes the result good is what the agent is
//! told around them: write the page's skeleton first, fill one part at a
//! time, end with a report and the next choices. That script used to live
//! nowhere, so every request for a page was improvised.
//!
//! A recipe is one markdown file: a front matter (the command, the kind
//! of page, the questions to ask before spending, what its parts are
//! called) and the script. Hark's own come with the app; a person's live
//! in `<data dir>/recipes/` and weigh the same. The script reaches the
//! agent inside the message, in a block the transcript leaves out, so it
//! works with any agent and the chat shows what was typed.
//!
//! Pure: text in, text out. The shell reads the folder and delivers.

use serde::Serialize;

/// The block the script travels in. `transcript::typed_text` drops it
/// when a session is read back, so the chat shows what the person typed.
pub const TAG: &str = "hark-recipe";

/// Commands a recipe may not take: Hark's own, and the two of the CLI
/// that Hark itself sends (a recipe named `compact` would rewrite the
/// compaction Hark asks for).
pub const RESERVED: [&str; 6] = ["modo", "rename", "board", "usage", "compact", "clear"];

const MAX_QUESTIONS: usize = 6;
const MAX_OPTIONS: usize = 6;
const MAX_LABEL: usize = 40;
const MAX_OPTION: usize = 60;
const MAX_SCRIPT: usize = 16_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Question {
    pub label: String,
    pub options: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    /// Came with the app.
    Builtin,
    /// A file in the person's recipes folder.
    User,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Recipe {
    pub command: String,
    /// The kind of page it makes (`design`, `slides`, `doc`, `sheet`…), or empty.
    pub kind: String,
    pub description: String,
    pub questions: Vec<Question>,
    /// What the page's parts are called ("pranchas", "slides"), for the script.
    pub parts: Option<String>,
    /// What the agent is told. Never shown in the chat.
    #[serde(skip)]
    pub script: String,
    pub source: Source,
}

/// A command is a short lowercase word: it is typed after a slash, and it
/// never becomes a path.
pub fn valid_command(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_lowercase())
        && name.len() <= 32
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !RESERVED.contains(&name)
}

fn unquote(s: &str) -> &str {
    let s = s.trim();
    for q in ['"', '\''] {
        if s.len() >= 2 && s.starts_with(q) && s.ends_with(q) {
            return &s[1..s.len() - 1];
        }
    }
    s
}

/// `Label: [a, b, c]` of a questions list.
fn question(item: &str) -> Result<Question, String> {
    let (label, rest) = item.split_once(':').ok_or_else(|| format!("a question needs `label: [options]`: {item}"))?;
    let rest = rest.trim();
    let inner = rest
        .strip_prefix('[')
        .and_then(|r| r.strip_suffix(']'))
        .ok_or_else(|| format!("the options of a question go in brackets: {item}"))?;
    let label = unquote(label).to_string();
    let options: Vec<String> = inner.split(',').map(|o| unquote(o).to_string()).filter(|o| !o.is_empty()).collect();
    if label.is_empty() || label.chars().count() > MAX_LABEL {
        return Err(format!("a question's label has 1 to {MAX_LABEL} characters: {item}"));
    }
    if options.len() < 2 || options.len() > MAX_OPTIONS {
        return Err(format!("a question has 2 to {MAX_OPTIONS} options: {item}"));
    }
    if options.iter().any(|o| o.chars().count() > MAX_OPTION) {
        return Err(format!("an option has up to {MAX_OPTION} characters: {item}"));
    }
    Ok(Question { label, options })
}

/// A recipe out of its file. The front matter is a small subset of yaml:
/// `key: value` lines and one list, the questions. Keys read in English
/// or Portuguese. Anything it does not understand is an error with the
/// line in it, never a guess.
pub fn parse(text: &str) -> Result<Recipe, String> {
    let text = text.trim_start_matches('\u{feff}');
    let rest = text.strip_prefix("---").ok_or("a recipe starts with a front matter between `---` lines")?;
    let (front, body) = rest.split_once("\n---").ok_or("the front matter is not closed with `---`")?;
    let script = body.trim_start_matches('-').trim();
    let mut recipe = Recipe {
        command: String::new(),
        kind: String::new(),
        description: String::new(),
        questions: Vec::new(),
        parts: None,
        script: script.to_string(),
        source: Source::User,
    };
    let mut in_questions = false;
    for line in front.lines() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        if let Some(item) = line.trim_start().strip_prefix("- ") {
            if !in_questions {
                return Err(format!("a list item outside `questions`: {line}"));
            }
            if recipe.questions.len() == MAX_QUESTIONS {
                return Err(format!("a recipe asks up to {MAX_QUESTIONS} questions"));
            }
            recipe.questions.push(question(item)?);
            continue;
        }
        let (key, value) = line.split_once(':').ok_or_else(|| format!("not `key: value`: {line}"))?;
        let value = unquote(value).to_string();
        in_questions = false;
        match key.trim() {
            "command" | "comando" => recipe.command = value,
            "kind" | "tipo" => recipe.kind = value,
            "description" | "descrição" | "descricao" => recipe.description = value,
            "parts" | "partes" => recipe.parts = Some(value).filter(|v| !v.is_empty()),
            "questions" | "perguntas" => in_questions = true,
            other => return Err(format!("unknown key `{other}`")),
        }
    }
    if !valid_command(&recipe.command) {
        return Err(format!("`{}` is not a command a recipe can take (a short lowercase word, not one of Hark's)", recipe.command));
    }
    if !recipe.kind.chars().all(|c| c.is_ascii_lowercase()) {
        return Err(format!("`{}` is not a kind of page", recipe.kind));
    }
    if recipe.script.is_empty() {
        return Err("a recipe needs its script after the front matter".into());
    }
    if recipe.script.chars().count() > MAX_SCRIPT {
        return Err(format!("the script has up to {MAX_SCRIPT} characters"));
    }
    Ok(recipe)
}

/// Hark's recipes and the person's, as one list by command: a file of the
/// person's with the name of one of Hark's replaces it.
pub fn merge(builtin: Vec<Recipe>, user: Vec<Recipe>) -> Vec<Recipe> {
    let mut out: Vec<Recipe> = builtin.into_iter().filter(|b| !user.iter().any(|u| u.command == b.command)).collect();
    for u in user {
        if !out.iter().any(|o| o.command == u.command) {
            out.push(u);
        }
    }
    out.sort_by(|a, b| a.command.cmp(&b.command));
    out
}

/// The recipe a typed message calls, and the request after the command.
/// Only a message that starts with `/command` at a word's end calls one.
pub fn call<'a>(text: &str, recipes: &'a [Recipe]) -> Option<(&'a Recipe, String)> {
    let rest = text.strip_prefix('/')?;
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let recipe = recipes.iter().find(|r| r.command == rest[..end])?;
    Some((recipe, rest[end..].trim().to_string()))
}

/// What every recipe's script starts with: the order of the work, and
/// the shape of the report. The recipe's own script says what the parts
/// are and how one is marked as still to do.
fn protocol(recipe: &Recipe) -> String {
    let parts = recipe.parts.as_deref().unwrap_or("partes");
    format!(
        "Você está seguindo a receita `/{command}` do Hark. O pedido da pessoa vem depois deste bloco. Faça nesta ordem:\n\
\n\
1. **Uma página.** Escreva uma página de artefato do Hark, pelas regras de páginas que você já tem (a skill `hark-artifact`, ou a seção \"Páginas\" das suas instruções): a pasta, o nome do arquivo e o formato vêm de lá. Se o pedido é sobre uma página que já existe, edite essa.\n\
2. **O esqueleto primeiro.** A primeira escrita é o plano da página: todas as {parts} no lugar, cada uma com o seu nome e marcada como por fazer, ainda sem conteúdo. Quem está olhando vê o plano antes de qualquer parte pronta.\n\
3. **Uma parte por vez.** Preencha uma das {parts} em cada escrita, tirando a marca de por fazer. Não reescreva a página inteira a cada passo.\n\
4. **Não pergunte antes de começar.** O que faltou decidir, decida, e diga no relatório.\n\
5. **Relatório no fim**, curto: o que fez; o que é inventado (dados, nomes, números); o que você não conferiu. Termine com uma pergunta e de duas a quatro opções de próximo passo, neste bloco, uma opção por linha, cada uma com até 60 caracteres:\n\
\n\
```hark-options\n\
Primeira opção\n\
Segunda opção\n\
```\n\
\n\
A pessoa responde clicando numa opção. Responda na língua do pedido.",
        command = recipe.command,
    )
}

/// The message as the agent gets it: the script in its block, then what
/// the person typed, whole. A message that calls no recipe is untouched.
/// The block comes first so the message does not start with a slash (the
/// CLI would take it for a command of its own).
pub fn wire(text: &str, recipes: &[Recipe]) -> String {
    match call(text, recipes) {
        Some((recipe, _)) => format!("<{TAG}>\n{}\n\n{}\n</{TAG}>\n\n{}", protocol(recipe), recipe.script, text),
        None => text.to_string(),
    }
}

const DESIGN_PT: &str = "---\ncommand: design\nkind: design\ndescription: Uma tela ou um fluxo, desenhado em pranchas\nparts: pranchas\nquestions:\n  - Tamanho: [Desktop 1440x900, Celular 390x844, Os dois]\n  - Fidelidade: [Rascunho em cinza, Visual acabado]\n---\n";
const DESIGN_EN: &str = "---\ncommand: design\nkind: design\ndescription: A screen or a flow, drawn as artboards\nparts: pranchas\nquestions:\n  - Size: [Desktop 1440x900, Phone 390x844, Both]\n  - Fidelity: [Grey wireframe, Finished look]\n---\n";
const DESIGN: &str = "A página é um design: um `.html` com `<meta name=\"hark-kind\" content=\"design\">` e o tamanho em `<meta name=\"hark-canvas\">`.\n\
\n\
- Cada tela do pedido é uma prancha: `<section data-artboard=\"Nome\">`, filha direta do `<body>`. Um fluxo são os seus passos; um componente são os seus estados e variações. De três a oito pranchas.\n\
- Esqueleto: todas as pranchas com o nome e `data-todo`, vazias: `<section data-artboard=\"Pagamento\" data-todo></section>`. O `<style>` da página inteira já vai nesta primeira escrita.\n\
- Ao desenhar uma prancha, tire o `data-todo` dela.\n\
- As peças de cada prancha levam nome: `data-part=\"Botão pagar\"` no botão, no card, no bloco. É por ele que um comentário aponta a peça.\n\
- Texto de verdade, do assunto do pedido; nada de lorem ipsum. Dados de exemplo são inventados, e o relatório diz isso.";

const SLIDES_PT: &str = "---\ncommand: slides\nkind: slides\ndescription: Uma apresentação, slide a slide\nparts: slides\nquestions:\n  - Tamanho: [Curta (5 slides), Média (10 slides), Longa (15 slides)]\n  - Tom: [Sóbrio, Vivo]\n---\n";
const SLIDES_EN: &str = "---\ncommand: slides\nkind: slides\ndescription: A deck, slide by slide\nparts: slides\nquestions:\n  - Length: [Short (5 slides), Medium (10 slides), Long (15 slides)]\n  - Tone: [Sober, Lively]\n---\n";
const SLIDES: &str = "A página é uma apresentação: um `.html` com `<meta name=\"hark-kind\" content=\"slides\">`, cada slide um `<section>` direto no `<body>`, 1280×720.\n\
\n\
- Esqueleto: todos os slides, cada um só com o seu título num `<h1>` ou `<h2>` e `data-todo` no `<section>`. O `<style>` do deck inteiro já vai nesta primeira escrita.\n\
- Ao escrever um slide, tire o `data-todo` dele. Uma ideia por slide, pouco texto, grande.\n\
- O primeiro slide é o título; o último é o que fica: a decisão pedida ou os próximos passos.";

const DOC_PT: &str = "---\ncommand: doc\nkind: doc\ndescription: Um documento, seção a seção\nparts: seções\nquestions:\n  - Formato: [Registro de decisão (ADR), Guia passo a passo, Relatório, Nota curta]\n---\n";
const DOC_EN: &str = "---\ncommand: doc\nkind: doc\ndescription: A document, section by section\nparts: seções\nquestions:\n  - Format: [Decision record (ADR), Step-by-step guide, Report, Short note]\n---\n";
const DOC: &str = "A página é um documento em markdown (`.md`).\n\
\n\
- Esqueleto: o título, um parágrafo de abertura que diz em uma frase o que a página é e para quem, e os cabeçalhos `##` de todas as seções, cada um seguido de uma linha só com `_por fazer_`.\n\
- Ao escrever uma seção, troque o `_por fazer_` pelo texto dela.\n\
- O que você afirma sobre o código ou o projeto, confira antes no próprio projeto; o que não conferiu vai no relatório.";

const SHEET_PT: &str = "---\ncommand: sheet\nkind: sheet\ndescription: Uma planilha, com abas e fórmulas\nparts: abas\nquestions:\n  - Fórmulas: [Com totais e médias, Só os dados]\n---\n";
const SHEET_EN: &str = "---\ncommand: sheet\nkind: sheet\ndescription: A spreadsheet, with tabs and formulas\nparts: abas\nquestions:\n  - Formulas: [With totals and averages, Data only]\n---\n";
const SHEET: &str = "A página é uma planilha (`.sheet.json`), no formato que as regras de páginas descrevem.\n\
\n\
- Esqueleto: todas as abas, cada uma com as suas `columns` e `rows` vazio.\n\
- Depois, uma aba por escrita: as linhas e, por último, as fórmulas (uma string que começa com `=`).\n\
- Números que não vieram do pedido nem do projeto são inventados: diga quais no relatório.";

const MOTION_PT: &str = "---\ncommand: motion\nkind: motion\ndescription: Um vídeo curto, cena a cena\nparts: cenas\nquestions:\n  - Duração: [15 s, 30 s, 60 s]\n  - Estilo: [Janelas em ordem, Texto grande, Diagrama]\n---\n";
const MOTION_EN: &str = "---\ncommand: motion\nkind: motion\ndescription: A short video, scene by scene\nparts: cenas\nquestions:\n  - Length: [15 s, 30 s, 60 s]\n  - Style: [Windows in order, Big type, Diagram]\n---\n";
const MOTION: &str = "A página é um motion: um vídeo curto em cenas, num `.html` só, com `<meta name=\"hark-kind\" content=\"motion\">`, desenhado para 1280×720.\n\
\n\
- Cada cena é um `<section data-scene=\"Nome\" data-duration=\"5\">`, filha direta do `<body>`. A duração é em segundos, de 1 a 60, e as cenas tocam na ordem do arquivo. De quatro a oito cenas; a soma das durações é a duração pedida.\n\
- A animação é css: `@keyframes` e `animation` nos elementos da cena, com `animation-fill-mode: both` e `animation-delay` para a ordem de entrada. Nada dura mais que a cena em que está.\n\
- Não escreva tocador, botões, teclas, contagem de tempo nem `<script>`: o Hark mostra uma cena por vez, toca, pausa e posiciona as animações. Não esconda nem empilhe as `<section>` você mesmo.\n\
- Esqueleto: todas as cenas com o nome, a duração e `data-todo`, vazias: `<section data-scene=\"Abertura\" data-duration=\"4\" data-todo></section>`. O `<style>` do vídeo inteiro (fundo, tipografia, os `@keyframes` comuns) já vai nesta primeira escrita.\n\
- Ao animar uma cena, tire o `data-todo` dela. Uma ideia por cena, pouco texto, grande. Sem som.\n\
- Texto de verdade, do assunto do pedido; nada de lorem ipsum. Nomes e números de exemplo são inventados, e o relatório diz isso.";

/// The recipes that come with the app, with the questions in the
/// interface's language. The scripts are the agent's, in one language.
pub fn builtin(english: bool) -> Vec<Recipe> {
    let pick = |pt: &'static str, en: &'static str| if english { en } else { pt };
    [(pick(DESIGN_PT, DESIGN_EN), DESIGN), (pick(SLIDES_PT, SLIDES_EN), SLIDES), (pick(DOC_PT, DOC_EN), DOC), (pick(SHEET_PT, SHEET_EN), SHEET), (pick(MOTION_PT, MOTION_EN), MOTION)]
        .into_iter()
        .map(|(front, script)| {
            let mut recipe = parse(&format!("{front}{script}")).expect("a builtin recipe parses");
            recipe.source = Source::Builtin;
            recipe
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const MOTION: &str = "---\ncomando: motion\ntipo: motion\ndescrição: Um vídeo curto em cenas\nperguntas:\n  - Estilo: [Janelas em ordem, Texto grande, Diagrama]\n  - duração: [15 s, 30 s, 60 s]\npartes: cenas\n---\nPlaneje as cenas, escreva o esqueleto, preencha uma por vez.\n";

    #[test]
    fn a_recipe_is_read_from_its_file_in_either_language() {
        let r = parse(MOTION).unwrap();
        assert_eq!((r.command.as_str(), r.kind.as_str(), r.parts.as_deref()), ("motion", "motion", Some("cenas")));
        assert_eq!(r.description, "Um vídeo curto em cenas");
        assert_eq!(r.questions.len(), 2);
        assert_eq!(r.questions[0], Question { label: "Estilo".into(), options: vec!["Janelas em ordem".into(), "Texto grande".into(), "Diagrama".into()] });
        assert_eq!(r.script, "Planeje as cenas, escreva o esqueleto, preencha uma por vez.");
        assert_eq!(r.source, Source::User);
        let en = parse("---\ncommand: brief\nkind: doc\ndescription: \"A one-page brief\"\n---\nWrite it.").unwrap();
        assert_eq!((en.command.as_str(), en.description.as_str(), en.questions.len()), ("brief", "A one-page brief", 0));
    }

    #[test]
    fn a_file_that_is_not_a_recipe_says_why() {
        assert!(parse("just text").unwrap_err().contains("front matter"));
        assert!(parse("---\ncommand: x\n").unwrap_err().contains("not closed"));
        assert!(parse("---\ncommand: x\nfoo: 1\n---\nbody").unwrap_err().contains("unknown key `foo`"));
        assert!(parse("---\ncommand: x\n---\n").unwrap_err().contains("script"));
        assert!(parse("---\ncommand: x\nquestions:\n  - Estilo: a, b\n---\nbody").unwrap_err().contains("brackets"));
        assert!(parse("---\ncommand: x\nquestions:\n  - Estilo: [só uma]\n---\nbody").unwrap_err().contains("2 to 6 options"));
    }

    #[test]
    fn a_command_is_a_short_word_that_is_not_one_of_harks() {
        assert!(valid_command("design") && valid_command("pitch-deck") && valid_command("v2"));
        for bad in ["", "Design", "../x", "a b", "a/b", "1x", "compact", "modo", "usage", &"x".repeat(33)] {
            assert!(!valid_command(bad), "{bad}");
        }
        assert!(parse("---\ncommand: compact\n---\nbody").unwrap_err().contains("not a command"));
        assert!(parse("---\ncommand: ../../etc\n---\nbody").unwrap_err().contains("not a command"));
    }

    #[test]
    fn the_builtin_recipes_parse_in_both_languages() {
        for english in [false, true] {
            let all = builtin(english);
            let names: Vec<&str> = all.iter().map(|r| r.command.as_str()).collect();
            assert_eq!(names, ["design", "slides", "doc", "sheet", "motion"]);
            assert!(all.iter().all(|r| r.source == Source::Builtin && !r.questions.is_empty() && !r.description.is_empty()));
        }
        assert_eq!(builtin(true)[0].questions[0].label, "Size");
        assert_eq!(builtin(false)[0].questions[0].label, "Tamanho");
        // The script is the agent's: the same in both.
        assert_eq!(builtin(true)[0].script, builtin(false)[0].script);
    }

    #[test]
    fn the_design_recipe_asks_for_named_pieces() {
        // A comment on a piece says it by its name (domain::comments, Anchor::Element).
        assert!(DESIGN.contains("data-part=\"Botão pagar\""), "{DESIGN}");
    }

    #[test]
    fn the_motion_recipe_says_what_a_scene_is_and_that_the_player_is_harks() {
        let all = builtin(false);
        let motion = all.iter().find(|r| r.command == "motion").expect("a /motion recipe comes with the app");
        assert_eq!((motion.kind.as_str(), motion.parts.as_deref()), ("motion", Some("cenas")));
        assert!(motion.script.contains("<meta name=\"hark-kind\" content=\"motion\">"), "{}", motion.script);
        assert!(motion.script.contains("<section data-scene=\"Nome\" data-duration=\"5\">"), "{}", motion.script);
        assert!(motion.script.contains("data-todo"), "the skeleton marks what is still to do: {}", motion.script);
        // The agent writes the scenes and nothing that plays them.
        assert!(motion.script.contains("Não escreva tocador") && motion.script.contains("`<script>`"), "{}", motion.script);
        // The form asks how long, in both languages.
        assert_eq!(motion.questions[0].label, "Duração");
        assert_eq!(builtin(true).iter().find(|r| r.command == "motion").unwrap().questions[0].label, "Length");
        let sent = wire("/motion lançamento da 0.12", &all);
        assert!(sent.contains("todas as cenas no lugar"), "{sent}");
    }

    #[test]
    fn a_persons_recipe_replaces_harks_of_the_same_name() {
        let mine = parse("---\ncommand: design\n---\nMeu roteiro.").unwrap();
        let other = parse(MOTION).unwrap();
        let all = merge(builtin(false), vec![mine, other]);
        let names: Vec<&str> = all.iter().map(|r| r.command.as_str()).collect();
        assert_eq!(names, ["design", "doc", "motion", "sheet", "slides"]);
        assert_eq!((all[0].source, all[0].script.as_str()), (Source::User, "Meu roteiro."));
    }

    #[test]
    fn only_a_message_that_starts_with_the_command_calls_a_recipe() {
        let all = builtin(false);
        let (r, request) = call("/design tela de cobrança\nTamanho: Os dois", &all).unwrap();
        assert_eq!((r.command.as_str(), request.as_str()), ("design", "tela de cobrança\nTamanho: Os dois"));
        assert_eq!(call("/design", &all).unwrap().1, "");
        assert!(call("/designer x", &all).is_none());
        assert!(call("veja /design x", &all).is_none());
        assert!(call("/compact", &all).is_none());
        assert!(call("design x", &all).is_none());
    }

    #[test]
    fn the_agent_gets_the_script_in_a_block_and_the_words_as_typed() {
        let all = builtin(false);
        let typed = "/slides rollout do billing v2\nTom: Sóbrio";
        let sent = wire(typed, &all);
        // Not a slash at the start: the CLI would take it for its own command.
        assert!(sent.starts_with("<hark-recipe>\n"), "{sent}");
        assert!(sent.ends_with(&format!("</hark-recipe>\n\n{typed}")), "{sent}");
        assert!(sent.contains("receita `/slides`") && sent.contains("todas as slides no lugar"), "the protocol names the parts: {sent}");
        assert!(sent.contains("```hark-options"), "the report's options have a shape: {sent}");
        assert!(sent.contains("cada slide um `<section>`"), "the recipe's own script: {sent}");
        // What is read back is what was typed.
        assert_eq!(super::super::transcript::typed_text(&sent).as_deref(), Some(typed));
        // No recipe, no change.
        assert_eq!(wire("/compact", &all), "/compact");
        assert_eq!(wire("arruma o teste", &all), "arruma o teste");
    }
}
