//! The person's recipes, off the disk: every `.md` directly inside the
//! recipes folder (`<data dir>/recipes`). A file that is not a recipe is
//! reported by name with the reason, and never stops the others.
//!
//! The folder is listed, never addressed: a command typed in a chat is
//! matched against what was read here and is not turned into a path.

use std::path::Path;

use crate::domain::recipes::{parse, Recipe};

/// A file bigger than this is not a recipe (the script alone is capped
/// well below it): not read.
const MAX_BYTES: u64 = 128 * 1024;

/// The recipes in `dir`, by file name, and the files that failed to read
/// as one. A folder that does not exist is no recipes.
pub fn load(dir: &Path) -> (Vec<Recipe>, Vec<(String, String)>) {
    let mut names: Vec<_> = match std::fs::read_dir(dir) {
        Ok(entries) => entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "md") && e.file_type().is_ok_and(|t| t.is_file()))
            .map(|e| e.path())
            .collect(),
        Err(_) => return (Vec::new(), Vec::new()),
    };
    names.sort();
    let (mut recipes, mut errors) = (Vec::<Recipe>::new(), Vec::new());
    for path in names {
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_BYTES {
            errors.push((name, "too big to be a recipe".to_string()));
            continue;
        }
        let read = std::fs::read_to_string(&path).map_err(|e| e.to_string()).and_then(|text| parse(&text));
        match read {
            // Two files, one command: the first by name keeps it.
            Ok(r) if recipes.iter().any(|x| x.command == r.command) => errors.push((name, format!("`/{}` is already another file's", r.command))),
            Ok(r) => recipes.push(r),
            Err(why) => errors.push((name, why)),
        }
    }
    (recipes, errors)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_folder_is_read_file_by_file_and_a_bad_one_stops_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let put = |name: &str, text: &str| std::fs::write(dir.path().join(name), text).unwrap();
        put("brief.md", "---\ncommand: brief\nkind: doc\n---\nEscreva um resumo de uma página.");
        put("broken.md", "no front matter");
        put("again.md", "---\ncommand: brief\n---\nOutro roteiro.");
        put("notes.txt", "---\ncommand: notes\n---\nNot a markdown file.");
        std::fs::create_dir(dir.path().join("inside.md")).unwrap();
        let (recipes, errors) = load(dir.path());
        // `again.md` sorts first and keeps the command.
        assert_eq!(recipes.len(), 1);
        assert_eq!((recipes[0].command.as_str(), recipes[0].script.as_str()), ("brief", "Outro roteiro."));
        let failed: Vec<&str> = errors.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(failed, ["brief.md", "broken.md"]);
        assert!(errors[0].1.contains("already another file's") && errors[1].1.contains("front matter"));
    }

    #[test]
    fn no_folder_is_no_recipes() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(&dir.path().join("recipes")), (Vec::new(), Vec::new()));
    }
}
