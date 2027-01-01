//! Pure line-based diffing and unified `.patch` formatting for shared document bundles.

use serde::Serialize;

/// Kind of line inside a computed bundle diff.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DiffKind {
    /// Unchanged context line.
    Ctx,
    /// Added line present only in the target text.
    Add,
    /// Removed line present only in the base text.
    Del,
}

/// Single diff row rendered in the bundle timeline diff view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DiffLine {
    /// Change kind (`ctx`, `add`, or `del`).
    #[serde(rename = "t")]
    pub kind: DiffKind,
    /// 1-based line number in the relevant side of the diff.
    #[serde(rename = "ln")]
    pub line: usize,
    /// Raw line text without trailing newline.
    #[serde(rename = "s")]
    pub text: String,
}

fn diff_middle(mid_a: &[&str], mid_b: &[&str], prefix: usize, out: &mut Vec<DiffLine>) {
    if mid_a.len().saturating_mul(mid_b.len()) > 400_000 {
        for (i, line) in mid_a.iter().enumerate() {
            out.push(DiffLine {
                kind: DiffKind::Del,
                line: prefix + i + 1,
                text: (*line).to_owned(),
            });
        }
        for (j, line) in mid_b.iter().enumerate() {
            out.push(DiffLine {
                kind: DiffKind::Add,
                line: prefix + j + 1,
                text: (*line).to_owned(),
            });
        }
        return;
    }

    let rows = mid_a.len() + 1;
    let cols = mid_b.len() + 1;
    let mut dp = vec![0u32; rows * cols];
    for i in (0..mid_a.len()).rev() {
        for j in (0..mid_b.len()).rev() {
            dp[i * cols + j] = if mid_a[i] == mid_b[j] {
                dp[(i + 1) * cols + (j + 1)] + 1
            } else {
                dp[(i + 1) * cols + j].max(dp[i * cols + (j + 1)])
            };
        }
    }
    let (mut i, mut j) = (0usize, 0usize);
    while i < mid_a.len() && j < mid_b.len() {
        if mid_a[i] == mid_b[j] {
            out.push(DiffLine {
                kind: DiffKind::Ctx,
                line: prefix + j + 1,
                text: mid_a[i].to_owned(),
            });
            i += 1;
            j += 1;
        } else if dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)] {
            out.push(DiffLine {
                kind: DiffKind::Del,
                line: prefix + i + 1,
                text: mid_a[i].to_owned(),
            });
            i += 1;
        } else {
            out.push(DiffLine {
                kind: DiffKind::Add,
                line: prefix + j + 1,
                text: mid_b[j].to_owned(),
            });
            j += 1;
        }
    }
    while i < mid_a.len() {
        out.push(DiffLine {
            kind: DiffKind::Del,
            line: prefix + i + 1,
            text: mid_a[i].to_owned(),
        });
        i += 1;
    }
    while j < mid_b.len() {
        out.push(DiffLine {
            kind: DiffKind::Add,
            line: prefix + j + 1,
            text: mid_b[j].to_owned(),
        });
        j += 1;
    }
}

/// Computes a deterministic line diff between `base` and `target` using LCS for bounded inputs.
#[must_use]
pub fn compute_line_diff(base: &str, target: &str) -> Vec<DiffLine> {
    let a: Vec<&str> = if base.is_empty() {
        Vec::new()
    } else {
        base.lines().collect()
    };
    let b: Vec<&str> = if target.is_empty() {
        Vec::new()
    } else {
        target.lines().collect()
    };

    let mut prefix = 0usize;
    while prefix < a.len() && prefix < b.len() && a[prefix] == b[prefix] {
        prefix += 1;
    }
    let mut suffix = 0usize;
    while suffix + prefix < a.len()
        && suffix + prefix < b.len()
        && a[a.len() - 1 - suffix] == b[b.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let mut out = Vec::new();
    for (idx, line) in a.iter().take(prefix).enumerate() {
        out.push(DiffLine {
            kind: DiffKind::Ctx,
            line: idx + 1,
            text: (*line).to_owned(),
        });
    }

    diff_middle(
        &a[prefix..a.len() - suffix],
        &b[prefix..b.len() - suffix],
        prefix,
        &mut out,
    );

    let tail_start_b = b.len() - suffix;
    for (offset, line) in b[tail_start_b..].iter().enumerate() {
        out.push(DiffLine {
            kind: DiffKind::Ctx,
            line: tail_start_b + offset + 1,
            text: (*line).to_owned(),
        });
    }

    out
}

/// Formats a standard unified `.patch` file for a changed path between `base` and `target`.
#[must_use]
pub fn format_unified_patch(path: &str, base: &str, target: &str) -> String {
    use std::fmt::Write as _;

    let diff = compute_line_diff(base, target);
    let old_count = diff
        .iter()
        .filter(|d| matches!(d.kind, DiffKind::Ctx | DiffKind::Del))
        .count();
    let new_count = diff
        .iter()
        .filter(|d| matches!(d.kind, DiffKind::Ctx | DiffKind::Add))
        .count();
    let mut out = String::new();
    let _ = writeln!(out, "--- a/{path}");
    let _ = writeln!(out, "+++ b/{path}");
    let _ = writeln!(out, "@@ -1,{old_count} +1,{new_count} @@");
    for row in diff {
        let prefix = match row.kind {
            DiffKind::Ctx => ' ',
            DiffKind::Add => '+',
            DiffKind::Del => '-',
        };
        let _ = writeln!(out, "{prefix}{}", row.text);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_add_delete_and_context_lines() {
        let diff = compute_line_diff("a\nb\nc", "a\nb2\nc\nd");
        assert_eq!(
            diff,
            vec![
                DiffLine {
                    kind: DiffKind::Ctx,
                    line: 1,
                    text: "a".into()
                },
                DiffLine {
                    kind: DiffKind::Del,
                    line: 2,
                    text: "b".into()
                },
                DiffLine {
                    kind: DiffKind::Add,
                    line: 2,
                    text: "b2".into()
                },
                DiffLine {
                    kind: DiffKind::Ctx,
                    line: 3,
                    text: "c".into()
                },
                DiffLine {
                    kind: DiffKind::Add,
                    line: 4,
                    text: "d".into()
                },
            ]
        );
    }

    #[test]
    fn formats_unified_patch_headers() {
        let patch = format_unified_patch("live.rs", "old\n", "new\n");
        assert!(patch.starts_with("--- a/live.rs\n+++ b/live.rs\n@@ -1,1 +1,1 @@\n-old\n+new\n"));
    }
}
