# Working Guidelines

## Project Conventions

- **Commit messages use Conventional Commits** (`<type>(<scope>): <description>`): write description and body in English or Traditional Chinese as appropriate (e.g., `feat(auth): add GitHub OAuth login`, `fix(collab): resolve Y.js sync conflict`). Exception: archived change commits use `speclink(<change-name>): <summary>`, which release tooling relies on to identify archived changes.
- **Information lookup order**: existing specs and code in the project (with corresponding Skills) → currently connected documentation MCP servers → web search last. Never guess API signatures from memory.
- **Use existing UI components in `packages/ui`**: `packages/ui` holds customized shadcn/ui primitives with no `components.json`. When using the `shadcn` skill, check existing `packages/ui` components first (e.g. `callout.tsx` for alerts, `EmptyState.tsx` for empty states); components named by the skill that do not exist here (such as `Alert`, `Empty`) do not apply and must not be added solely to match the skill.

## Code Trade-offs

- Do not create abstraction layers for one-off code; do not add unrequested "flexibility" or "configurability".
- Validate errors only at system boundaries (user input, external APIs); treat internal code as trusted, and do not write guards for impossible scenarios.
- If you wrote 200 lines when 50 would do, rewrite it. Criterion: would a senior engineer find this overly complex?
- Handle dead code asymmetrically: remove imports, variables, or functions orphaned by your current change; mention pre-existing dead code briefly instead of deleting it.
- If there is a simpler approach, state it directly and make your assumptions explicit.

## Communication Style

- Reply in plain language: lead with the conclusion, then explain in everyday terms as if walking a colleague who has not seen this code through it.
- Avoid excessive jargon; when jargon is necessary, include a brief explanation.
