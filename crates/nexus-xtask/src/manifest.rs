//! Shared walk over parsed `Cargo.toml` dependency tables (including target-specific tables).

/// Collects every dependency table of `kinds` at the manifest root and under `[target.<cfg>]`.
pub(crate) fn dependency_tables<'a>(
    manifest: &'a toml::Value,
    kinds: &[&str],
) -> Vec<(String, &'a toml::map::Map<String, toml::Value>)> {
    let mut tables = Vec::new();
    for kind in kinds {
        if let Some(table) = manifest.get(kind).and_then(toml::Value::as_table) {
            tables.push(((*kind).to_owned(), table));
        }
    }
    if let Some(targets) = manifest.get("target").and_then(toml::Value::as_table) {
        for (target, value) in targets {
            for kind in kinds {
                if let Some(table) = value.get(kind).and_then(toml::Value::as_table) {
                    tables.push((format!("target.'{target}'.{kind}"), table));
                }
            }
        }
    }
    tables
}
