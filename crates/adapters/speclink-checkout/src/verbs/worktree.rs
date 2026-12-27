//! Local checkout worktree & submodule (mode 160000 gitlink) inspection verbs:
//! `speclink worktree status` and `speclink worktree preflight`.
//!
//! Operates purely on local git worktree topology + optional local spec folder
//! (`FsStore`) so both fs-mode and remote-mode checkouts can inspect branch
//! divergence, submodule conflicts, dirty landed `.meta.yaml`, and Wave-1
//! capability overlaps without touching remote state or raw process globals.

use std::fmt::Write as _;

use anyhow::{bail, Result};
use speclink_core as core;
use speclink_fs::FsStore;
use speclink_host::worktree::{
    preflight, status, MergeReadiness, WorktreePreflightReport, WorktreeStatusItem,
    WorktreeStatusReport,
};
use speclink_verbs::families::worktree::{WorktreeArgs, WorktreeCommands};
use speclink_verbs::render::{Paint, Rendered};

use crate::facts::Run;
use crate::remote::RemoteRun;
use crate::Io;

pub(super) fn local(run: &Run, a: &WorktreeArgs) -> Result<()> {
    let has_local_specs = run.ws().spec_dir().is_dir();
    run_standalone(run.ws(), has_local_specs, a, run.io)
}

pub(super) fn remote(run: &RemoteRun, a: &WorktreeArgs) -> Result<()> {
    run_standalone(run.ws(), false, a, run.run.io)
}

pub(crate) fn run_standalone(
    ws: &core::workspace::Workspace,
    has_local_specs: bool,
    a: &WorktreeArgs,
    io: &Io,
) -> Result<()> {
    let fs_store = has_local_specs.then(|| FsStore::new(&ws.root, &ws.spec_dir_name));
    let store_ref = fs_store.as_ref().map(|s| s as &dyn core::store::Store);
    let open_store = |root: &std::path::Path| -> Box<dyn core::store::Store> {
        Box::new(FsStore::new(root, &ws.spec_dir_name))
    };
    let paint = Paint::new(io.color);

    match &a.command {
        WorktreeCommands::Status { target, json } => {
            let report = status(ws, store_ref, target.as_deref(), open_store)?;
            let value = serde_json::to_value(&report)?;
            let stdout = if *json {
                format!("{}\n", serde_json::to_string_pretty(&value)?)
            } else {
                format_status_human(&report, &paint)
            };
            (io.out)(Rendered { stdout, stderr: String::new(), json: Some(value) });
            Ok(())
        }
        WorktreeCommands::Preflight { change, target, json } => {
            let report = preflight(ws, store_ref, change, target.as_deref(), open_store)?;
            let value = serde_json::to_value(&report)?;
            let stdout = if *json {
                format!("{}\n", serde_json::to_string_pretty(&value)?)
            } else {
                format_preflight_human(&report, &paint)
            };
            (io.out)(Rendered { stdout, stderr: String::new(), json: Some(value) });
            if !report.ready_to_merge {
                let summary = if report.blockers.is_empty() {
                    format!("worktree preflight failed for '{change}'")
                } else {
                    report.blockers.join("; ")
                };
                bail!("{summary}");
            }
            Ok(())
        }
    }
}

fn format_status_human(r: &WorktreeStatusReport, p: &Paint) -> String {
    let mut out = String::new();
    let target_short: String = r.target_commit.chars().take(8).collect();
    let _ = writeln!(out, "{} Target: {} ({})", p.cyan("Worktrees"), r.target, p.dim(&target_short));
    if r.in_linked_worktree {
        let _ = writeln!(
            out,
            "  {} running inside a linked worktree (switch to main checkout to merge)",
            p.yellow("note:")
        );
    }
    write_main_state(&mut out, &r.main, p);

    if !r.wave1_overlaps.is_empty() {
        let _ = writeln!(out, "\n{}", p.bold("Wave 1 capability overlaps:"));
        for w in &r.wave1_overlaps {
            let wt_tag = if w.has_worktree { " [worktree]" } else { "" };
            let peers: Vec<String> = w
                .overlaps
                .iter()
                .map(|o| format!("{} ({})", o.change, o.capabilities.join(", ")))
                .collect();
            let mut extra = String::new();
            if !w.archive_after.is_empty() {
                extra.push_str(&format!(" — archive after: {}", w.archive_after.join(", ")));
            }
            if !w.conflicts_with.is_empty() {
                extra.push_str(&format!(" — conflicts with: {}", w.conflicts_with.join(", ")));
            }
            let _ = writeln!(
                out,
                "  {} {} [{}]{wt_tag} — overlaps: {}{extra}",
                p.yellow("•"),
                w.change,
                w.stage,
                peers.join("; ")
            );
        }
    }

    if r.worktrees.is_empty() {
        let _ = writeln!(out, "\n{}", p.dim("No active speclink/* worktrees."));
        return out;
    }

    let _ = writeln!(out, "\n{}", p.bold("Active worktrees:"));
    for item in &r.worktrees {
        write_worktree_item(&mut out, item, p);
    }
    out
}

fn format_preflight_human(r: &WorktreePreflightReport, p: &Paint) -> String {
    let mut out = String::new();
    let badge = match r.status {
        MergeReadiness::Ready => p.green("READY"),
        MergeReadiness::SubmoduleFirst => p.yellow("SUBMODULE_FIRST"),
        MergeReadiness::NeedsCleanup => p.yellow("NEEDS_CLEANUP"),
        MergeReadiness::Blocked => p.red("BLOCKED"),
    };
    let target_short: String = r.target_commit.chars().take(8).collect();
    let _ = writeln!(
        out,
        "Preflight {}: {} (target {} {})",
        r.change,
        badge,
        r.target,
        p.dim(&target_short)
    );
    write_main_state(&mut out, &r.main, p);
    if let Some(wt) = &r.worktree {
        write_worktree_item(&mut out, wt, p);
    }
    if !r.submodule_conflicts.is_empty() {
        let _ = writeln!(
            out,
            "  {} submodule gitlink(s) to merge first: {}",
            p.yellow("!"),
            r.submodule_conflicts.join(", ")
        );
    }
    if !r.file_conflicts.is_empty() {
        let _ = writeln!(
            out,
            "  {} merge-tree file conflict(s): {}",
            p.red("✗"),
            r.file_conflicts.join(", ")
        );
    }
    for blocker in &r.blockers {
        let _ = writeln!(out, "  {} {blocker}", p.red("blocker:"));
    }
    for warning in &r.warnings {
        let _ = writeln!(out, "  {} {warning}", p.yellow("warning:"));
    }
    for step in &r.remediations {
        let _ = writeln!(out, "  {} {step}", p.cyan("next:"));
    }
    out
}

fn write_main_state(out: &mut String, m: &speclink_host::worktree::MainCheckoutState, p: &Paint) {
    let branch = m.branch.as_deref().unwrap_or("(detached HEAD)");
    let state = if m.clean {
        p.green("clean")
    } else if m.clean_except_landed_meta {
        p.yellow("dirty (landed .meta.yaml only)")
    } else {
        p.red("dirty")
    };
    let _ = writeln!(out, "  Main ({branch}): {state}");
    for landed in &m.dirty_landed_meta {
        let arch = if landed.ready_to_archive { " [ready to archive]" } else { "" };
        let _ = writeln!(out, "    - landed metadata: {} ({}){arch}", landed.path, landed.change);
    }
    for sub in &m.dirty_submodules {
        let _ = writeln!(out, "    - dirty submodule: {}", sub.path);
    }
    for path in &m.dirty_paths {
        let _ = writeln!(out, "    - dirty path: {path}");
    }
}

fn write_worktree_item(out: &mut String, item: &WorktreeStatusItem, p: &Paint) {
    let readiness = match item.merge_readiness {
        MergeReadiness::Ready => p.green(item.merge_readiness.as_str()),
        MergeReadiness::SubmoduleFirst | MergeReadiness::NeedsCleanup => {
            p.yellow(item.merge_readiness.as_str())
        }
        MergeReadiness::Blocked => p.red(item.merge_readiness.as_str()),
    };
    let clean_label = if item.clean { "clean" } else { "dirty" };
    let _ = writeln!(
        out,
        "  {} {} ({}) [{}] +{}/-{} tasks {}/{} review:{} verify:{} — {}",
        p.cyan("•"),
        item.change,
        item.branch,
        clean_label,
        item.ahead,
        item.behind,
        item.tasks_completed,
        item.tasks_total,
        item.review.state,
        item.verify.state,
        readiness
    );
    let _ = writeln!(out, "    path: {}", item.path);
    if !item.submodules_changed.is_empty() {
        let subs: Vec<String> = item
            .submodules_changed
            .iter()
            .map(|s| {
                if s.diverged_on_target {
                    format!("{} (diverged)", s.path)
                } else {
                    s.path.clone()
                }
            })
            .collect();
        let _ = writeln!(out, "    submodules: {}", subs.join(", "));
    }
    for sib in &item.overlapping_worktrees {
        let mut parts = Vec::new();
        if !sib.capabilities.is_empty() {
            parts.push(format!("caps: {}", sib.capabilities.join(", ")));
        }
        if !sib.shared_submodules.is_empty() {
            parts.push(format!("submodules: {}", sib.shared_submodules.join(", ")));
        }
        if !sib.shared_paths.is_empty() {
            parts.push(format!("paths: {}", sib.shared_paths.join(", ")));
        }
        let _ = writeln!(out, "    overlaps with {}: {}", sib.change, parts.join("; "));
    }
}
