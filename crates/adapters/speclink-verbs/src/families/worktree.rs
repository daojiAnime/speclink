//! Local git worktree & submodule inspection verbs:
//! `speclink worktree status` and `speclink worktree preflight`.

use clap::{Args, Subcommand};
use speclink_core::command::CommandError;

use crate::{CommandTarget, LocalOnlyReason, ToCommand, VerbInputs};

#[derive(Args, Debug)]
pub struct WorktreeArgs {
    #[command(subcommand)]
    pub command: WorktreeCommands,
}

#[derive(Subcommand, Debug)]
pub enum WorktreeCommands {
    /// Show main checkout cleanliness, Wave-1 overlaps, and active speclink/* worktrees
    Status {
        /// Target branch or commit to compare worktrees against (default: main HEAD)
        #[arg(long)]
        target: Option<String>,
        /// Output as JSON
        #[arg(long)]
        json: bool,
    },
    /// Run a pre-merge readiness check for one active change worktree
    Preflight {
        /// Change name (for branch speclink/<change>)
        change: String,
        /// Target branch or commit to merge into (default: main HEAD)
        #[arg(long)]
        target: Option<String>,
        /// Output as JSON
        #[arg(long)]
        json: bool,
    },
}

impl WorktreeArgs {
    pub fn name(&self) -> &'static str {
        match self.command {
            WorktreeCommands::Status { .. } => "worktree status",
            WorktreeCommands::Preflight { .. } => "worktree preflight",
        }
    }
}

impl ToCommand for WorktreeArgs {
    fn to_command(&self, _inputs: VerbInputs) -> Result<CommandTarget, CommandError> {
        Ok(CommandTarget::LocalOnly { verb: self.name(), reason: LocalOnlyReason::NeedsCheckout })
    }
}

#[cfg(test)]
mod tests {
    use crate::families::test_support::{local_only_of, name_of, policy_of};
    use crate::StdinPolicy;

    #[test]
    fn worktree_verbs_are_local_only() {
        for (argv, want) in [
            (&["worktree", "status"][..], "worktree status"),
            (&["worktree", "status", "--target", "main", "--json"], "worktree status"),
            (&["worktree", "preflight", "add-auth"], "worktree preflight"),
            (
                &["worktree", "preflight", "add-auth", "--target", "main", "--json"],
                "worktree preflight",
            ),
        ] {
            assert_eq!(local_only_of(argv), Some(want), "{argv:?}");
            assert_eq!(name_of(argv), want, "{argv:?}");
            assert_eq!(policy_of(argv), StdinPolicy::Never, "{argv:?}");
        }
    }

    #[test]
    fn preflight_requires_change_name() {
        let err = crate::parse(["worktree", "preflight"]).err().expect("change name is required");
        assert_eq!(err.kind, crate::ParseErrorKind::Usage);
    }
}
