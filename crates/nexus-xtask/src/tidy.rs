//! Structural checks enforcing crate tiers, lint inheritance, `//! ## Invariants`, `AGENTS.md`, and SPA hygiene.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use crate::manifest::dependency_tables;

/// Tier 0: vocabulary crates (no internal workspace dependencies).
const VOCABULARY: &[&str] = &["nexus-core"];
/// Tier 1: capability services (depend on vocabulary only).
const SERVICES: &[&str] = &[
    "nexus-crypto",
    "nexus-db",
    "nexus-inference",
    "nexus-mail",
    "nexus-oauth",
];
/// Tier 2: domain features (depend on vocabulary and services only; isolated from peers).
const FEATURES: &[&str] = &[
    "nexus-accounts",
    "nexus-invitations",
    "nexus-studio",
    "nexus-workspace",
];
/// Tier 3: server & binary (may depend on all lower tiers).
const SERVER: &[&str] = &["nexus-server"];
/// Meta tooling crate (depends on zero product crates).
const META: &[&str] = &["nexus-xtask"];

const INVARIANT_MARKER: &str = "//! ## Invariants";
const AGENTS_SUMMARY_WORD_LIMIT: usize = 80;
const AGGREGATE_AGENTS_DIRS: &[&str] = &["crates", "ui", "ui/src", "ui/unit", "ui/test"];
const FORBIDDEN_AGENTS_EXTENSIONS: &[&str] = &[".rs", ".ts", ".mjs", ".css", ".json", ".html"];
const FORBIDDEN_AGENTS_DEPENDENCIES: &[&str] = &[
    "axum",
    "sqlx",
    "valibot",
    "codemirror",
    "esbuild",
    "jsdom",
    "lettre",
    "openidconnect",
];

/// Runs every structural check against `root` and returns all violations.
#[must_use]
pub(crate) fn all_violations(root: &Path) -> Vec<String> {
    let mut violations = tier_dependency_violations(root);
    violations.extend(marker_violations(root));
    violations.extend(lint_inheritance_violations(root));
    violations.extend(agents_md_violations(root));
    violations.extend(ui_source_violations(root));
    violations
}

fn all_product_crates() -> Vec<&'static str> {
    [VOCABULARY, SERVICES, FEATURES, SERVER].concat()
}

fn allowed_internal_deps(name: &str) -> Option<Vec<&'static str>> {
    if VOCABULARY.contains(&name) || META.contains(&name) {
        Some(Vec::new())
    } else if SERVICES.contains(&name) {
        Some(VOCABULARY.to_vec())
    } else if FEATURES.contains(&name) {
        Some([VOCABULARY, SERVICES].concat())
    } else if SERVER.contains(&name) {
        Some([VOCABULARY, SERVICES, FEATURES].concat())
    } else {
        None
    }
}

fn list_subdirs(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| !n.starts_with('.'))
        .collect();
    names.sort();
    names
}

fn tier_dependency_violations(root: &Path) -> Vec<String> {
    let mut violations = Vec::new();
    let known: BTreeSet<&str> = [VOCABULARY, SERVICES, FEATURES, SERVER, META]
        .concat()
        .into_iter()
        .collect();
    let product: BTreeSet<&str> = all_product_crates().into_iter().collect();

    let crates_dir = root.join("crates");
    for dir_name in list_subdirs(&crates_dir) {
        if !known.contains(dir_name.as_str()) {
            violations.push(format!(
                "crates/{dir_name}: unclassified crate; register it in nexus-xtask tier map"
            ));
        }
    }

    for name in known {
        let Some(allowed) = allowed_internal_deps(name) else {
            continue;
        };
        let manifest_path = crates_dir.join(name).join("Cargo.toml");
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            violations.push(format!("{}: missing Cargo.toml", manifest_path.display()));
            continue;
        };
        let Ok(parsed) = toml::from_str::<toml::Value>(&raw) else {
            violations.push(format!("{}: invalid TOML", manifest_path.display()));
            continue;
        };
        let tables = dependency_tables(
            &parsed,
            &["dependencies", "dev-dependencies", "build-dependencies"],
        );
        for (table_name, table) in tables {
            for dep in table.keys() {
                if product.contains(dep.as_str()) && !allowed.contains(&dep.as_str()) {
                    violations.push(format!(
                        "crates/{name}/Cargo.toml [{table_name}]: forbidden internal dependency `{dep}` (allowed: {allowed:?})"
                    ));
                }
            }
        }
    }
    violations
}

fn marker_violations(root: &Path) -> Vec<String> {
    let mut violations = Vec::new();
    let crates_dir = root.join("crates");
    for name in list_subdirs(&crates_dir) {
        let src = crates_dir.join(&name).join("src");
        let lib = src.join("lib.rs");
        let main = src.join("main.rs");
        let target = if lib.is_file() { lib } else { main };
        match fs::read_to_string(&target) {
            Ok(text) => {
                if !text.contains(INVARIANT_MARKER) {
                    violations.push(format!(
                        "{}: missing `{INVARIANT_MARKER}` crate-root doc block",
                        target.display()
                    ));
                }
            }
            Err(_) => violations.push(format!(
                "crates/{name}: missing crate root (src/lib.rs or src/main.rs)"
            )),
        }
    }
    violations
}

fn lint_inheritance_violations(root: &Path) -> Vec<String> {
    let mut violations = Vec::new();
    let crates_dir = root.join("crates");
    for name in list_subdirs(&crates_dir) {
        let manifest_path = crates_dir.join(&name).join("Cargo.toml");
        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(parsed) = toml::from_str::<toml::Value>(&raw) else {
            continue;
        };
        let inherits = parsed
            .get("lints")
            .and_then(toml::Value::as_table)
            .and_then(|t| t.get("workspace"))
            .and_then(toml::Value::as_bool)
            == Some(true);
        if !inherits {
            violations.push(format!(
                "crates/{name}/Cargo.toml: must inherit workspace lints via `[lints] workspace = true`"
            ));
        }
    }
    violations
}

fn check_agents_file(path: &Path, single_paragraph_only: bool, violations: &mut Vec<String>) {
    let Ok(raw) = fs::read_to_string(path) else {
        violations.push(format!("{}: missing AGENTS.md", path.display()));
        return;
    };
    let text = raw.replace("\r\n", "\n");
    let trimmed = text.trim();
    let mut lines = trimmed.lines();
    let Some(first) = lines.next() else {
        violations.push(format!("{}: empty AGENTS.md", path.display()));
        return;
    };
    if !first.starts_with("# ") {
        violations.push(format!(
            "{}: must open with a `# <Title>` heading",
            path.display()
        ));
    }

    // Extract opening summary paragraph (after blank line following `# Title`).
    let rest = trimmed[first.len()..].trim_start_matches('\n');
    let summary = rest.split("\n\n").next().unwrap_or("").trim();
    let words = summary.split_whitespace().count();
    if words == 0 || words >= AGENTS_SUMMARY_WORD_LIMIT {
        violations.push(format!(
            "{}: opening summary paragraph has {words} words (must be 1..<{AGENTS_SUMMARY_WORD_LIMIT})",
            path.display()
        ));
    }
    if single_paragraph_only && rest.contains("\n\n") {
        violations.push(format!(
            "{}: leaf AGENTS.md must be one title and one single paragraph under {AGENTS_SUMMARY_WORD_LIMIT} words",
            path.display()
        ));
    }

    let lower = trimmed.to_ascii_lowercase();
    for ext in FORBIDDEN_AGENTS_EXTENSIONS {
        if lower.contains(ext) {
            violations.push(format!(
                "{}: mentions concrete file extension `{ext}`; keep charters stale-proof",
                path.display()
            ));
        }
    }
    for dep in FORBIDDEN_AGENTS_DEPENDENCIES {
        let has_word = lower
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_')
            .any(|token| token == *dep);
        if has_word {
            violations.push(format!(
                "{}: mentions dependency `{dep}`; keep charters stale-proof",
                path.display()
            ));
        }
    }
}

fn agents_md_violations(root: &Path) -> Vec<String> {
    let mut violations = Vec::new();
    if !root.join("AGENTS.md").is_file() {
        violations.push("AGENTS.md: missing repository root charter".to_owned());
    }
    for rel in AGGREGATE_AGENTS_DIRS {
        check_agents_file(&root.join(rel).join("AGENTS.md"), false, &mut violations);
    }
    for parent in ["crates", "ui/src", "ui/unit", "ui/test"] {
        let base = root.join(parent);
        for child in list_subdirs(&base) {
            if matches!(child.as_str(), "fixtures" | "helpers") {
                continue;
            }
            check_agents_file(&base.join(&child).join("AGENTS.md"), true, &mut violations);
        }
    }
    violations
}

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if path.is_dir() {
            collect_files(&path, out);
        } else if path.is_file() {
            out.push(path);
        }
    }
}

fn ui_source_violations(root: &Path) -> Vec<String> {
    let mut violations = Vec::new();
    let src_dir = root.join("ui").join("src");
    if !src_dir.is_dir() {
        violations.push("ui/src: directory missing".to_owned());
        return violations;
    }

    let mut files = Vec::new();
    collect_files(&src_dir, &mut files);
    files.sort();

    let app_css_path = src_dir.join("app.css");
    let app_css = fs::read_to_string(&app_css_path).unwrap_or_default();

    for path in files {
        let rel = path
            .strip_prefix(&src_dir)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        let is_ts = Path::new(&rel)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ts"));
        let is_css = Path::new(&rel)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("css"));

        if is_ts {
            if rel.ends_with("/index.ts") || rel == "index.ts" {
                violations.push(format!("ui/src/{rel}: barrel index.ts files are forbidden"));
            }
            let Ok(text) = fs::read_to_string(&path) else {
                continue;
            };
            let normalized = text.replace("\r\n", "\n");
            let mut lines = normalized.lines();
            let first = lines.next().unwrap_or("");
            let second = lines.next().unwrap_or("");
            if !first.starts_with("// Scope:") || !second.starts_with("// Excludes:") {
                violations.push(format!(
                    "ui/src/{rel}: must start with `// Scope:` on line 1 and `// Excludes:` on line 2"
                ));
            }
            for (idx, line) in normalized.lines().enumerate() {
                if line.trim_start().starts_with("import ") && line.contains(".css") {
                    violations.push(format!(
                        "ui/src/{rel}:{}: TypeScript must not import CSS; import stylesheets from ui/src/app.css",
                        idx + 1
                    ));
                }
            }
        } else if is_css && rel != "app.css" {
            let expected = format!("./{rel}");
            if !app_css.contains(&expected) {
                violations.push(format!(
                    "ui/src/{rel}: orphan stylesheet not imported by ui/src/app.css"
                ));
            }
        }
    }

    violations
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_passes_all_structural_checks() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .to_path_buf();
        let violations = all_violations(&root);
        assert!(
            violations.is_empty(),
            "structural violations:\n{}",
            violations.join("\n")
        );
    }

    #[test]
    fn forbidden_dependency_edge_is_detected() {
        let tmp = tempfile::tempdir().unwrap();
        let core = tmp.path().join("crates/nexus-core");
        fs::create_dir_all(core.join("src")).unwrap();
        fs::write(
            core.join("Cargo.toml"),
            r#"[package]
name = "nexus-core"
version = "0.1.0"
edition = "2024"

[dependencies]
nexus-db = { path = "../nexus-db" }

[lints]
workspace = true
"#,
        )
        .unwrap();
        let violations = tier_dependency_violations(tmp.path());
        assert!(
            violations.iter().any(|v| v.contains("nexus-core")
                && v.contains("forbidden internal dependency `nexus-db`")),
            "expected forbidden edge violation, got: {violations:?}"
        );
    }

    #[test]
    fn orphan_css_and_missing_scope_headers_are_detected() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("ui/src/demo");
        fs::create_dir_all(&src).unwrap();
        fs::write(tmp.path().join("ui/src/app.css"), "@layer reset;\n").unwrap();
        fs::write(src.join("orphan.css"), ".x { color: red; }\n").unwrap();
        fs::write(
            src.join("bad.ts"),
            "import './orphan.css';\nexport const x = 1;\n",
        )
        .unwrap();
        let violations = ui_source_violations(tmp.path());
        assert!(violations.iter().any(|v| v.contains("orphan stylesheet")));
        assert!(
            violations
                .iter()
                .any(|v| v.contains("must start with `// Scope:`"))
        );
        assert!(
            violations
                .iter()
                .any(|v| v.contains("TypeScript must not import CSS"))
        );
    }
}
