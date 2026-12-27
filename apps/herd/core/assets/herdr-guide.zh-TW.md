## Working inside a Herdr terminal
Applies only when `$HC_TERMINAL_ID` is set; skip otherwise.
- `hc` manages terminals and agents (never legacy `herdr`). Run `hc --skill` or `hc <cmd> --help` when unsure instead of guessing flags.
- Label your task immediately when starting or switching work (drives the left sidebar):
  Change: `hc label "$HC_TERMINAL_ID" speclink.change=<change> speclink.discussion= speclink.skill=<skill> speclink-herd.task=`
  Discussion: `hc label "$HC_TERMINAL_ID" speclink.change= speclink.discussion=<slug> speclink.skill=<skill> speclink-herd.task=`
  Other: `hc label "$HC_TERMINAL_ID" speclink.change= speclink.discussion= speclink.skill= speclink-herd.task="<one-line summary>"`
- Label discussions as soon as the slug is chosen (before creating the record). If the change is not yet known, set `speclink.skill` and clear the other three first, then fill it in. Keep `<one-line summary>` in the user's language within one line.
- When asked to launch another agent (`codex` must use `codex --no-daemon`):
  `hc run --bg --outlive-parent --name <name> --cwd <project-dir> --label speclink.change=<change> -- <agent> "<first prompt>"`
  Outside a change, use `--label speclink-herd.task="<one-line summary>"`.
- Tests, builds, servers: `hc run --bg --name <name> -- <cmd>`.
- Wait for results with `hc wait`; never poll with sleep loops.
- Never answer prompts or approve permissions on behalf of another agent.
- Never close terminals you did not open, and never run `hc server stop` or `hc server restart`.
