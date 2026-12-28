# Skills

Agent skills are small on-demand instruction packs — a `SKILL.md` (plus any assets) that a coding agent loads when the task matches, instead of carrying everything in its system prompt. wigolo ships skills that teach an agent to use its tools *well*: cache-before-search, keyword-array queries, domain scoping, when to reach for `research` vs `agent`, how to read evidence scores.

Each skill is written around the `wigolo` command line (`wigolo search …`, `wigolo research …`), which always has all ten tools, and names the MCP tool as the alternative where the server lists it by default. Every example in the skills is checked against the CLI in the test suite.

## The catalog — 11 packs

| Pack | Teaches |
| --- | --- |
| `wigolo` | The hub: tool selection across all ten tools, cache-first pattern, response-field literacy. |
| `wigolo-search` | Multi-query search, depth tiers, domain scoping, freshness filters. |
| `wigolo-fetch` | Clean-markdown fetching, sections, JS rendering, authenticated sessions. |
| `wigolo-crawl` | Site indexing strategies and cache warming. |
| `wigolo-cache` | Querying the local knowledge cache before the network. |
| `wigolo-extract` | Structured extraction modes and schema design. |
| `wigolo-find-similar` | Hybrid semantic discovery and cold-start handling. |
| `wigolo-research` | Research briefs, depth choice, reading gaps/cross-references. |
| `wigolo-agent` | Autonomous data gathering with schemas and budgets. |
| `wigolo-diff` | Comparing page versions. |
| `wigolo-watch` | Change monitoring and webhooks. |

## Install

```bash
wigolo skills add                          # all packs, detected agents, project scope
wigolo skills add wigolo-search wigolo-fetch --agent claude-code,cursor
wigolo skills add --global                 # user scope instead of project/cwd
wigolo skills list                         # install state per agent
wigolo skills remove --dry-run             # show the removal plan first
```

Flags: `--global` (user scope; default is the current project), `--agent <id,...>` (default: detected agents), `--dry-run` (print the plan, touch nothing), `--json`, `--force` (overwrite user-modified files or replace individual file links).

## Supported hosts

| Host | Project scope | Global scope |
| --- | --- | --- |
| `claude-code` | `.claude/skills/<pack>/` | `~/.claude/skills/<pack>/` |
| `codex` | `.agents/skills/<pack>/` | `~/.agents/skills/<pack>/` |
| `cursor` | `.agents/skills/<pack>/` | `~/.cursor/skills/<pack>/` |
| `gemini-cli` | `.agents/skills/<pack>/` | `~/.agents/skills/<pack>/` |
| `cline` | `.cline/skills/<pack>/` | `~/.cline/skills/<pack>/` |
| `windsurf` | `.windsurf/rules/wigolo.md` | fenced block in `~/.codeium/windsurf/memories/global_rules.md` |

Windsurf doesn't read skill directories, so it receives a single all-in-one digest (`wigolo-digest`) as a rules file at project scope, or an owned fenced block inside the shared global rules file — removal deletes exactly that block, nothing else.

## The receipts model

Every install is recorded in a receipt store (`~/.wigolo/skills/receipts.json`) with a per-file content hash. That buys you:

- **Idempotent re-adds** — running `skills add` again is a no-op for unchanged packs and a clean upgrade for changed ones.
- **Byte-exact installs** — files are written deterministically (LF line endings), so hashes are stable and drift is detectable.
- **Safe removal** — `skills remove` deletes only files wigolo wrote whose hashes still match. A file you edited is left alone (and named), unless you pass `--force`.
- **Adopt-and-upgrade** — packs already present from an older wigolo or from other skills tooling are recognized and adopted into the receipt store rather than duplicated or clobbered.

Receipts are claims, not authority: every recorded path is bounds-checked against the known target layout before any delete, so a hand-edited receipts file can't direct a deletion outside skill directories.

## Reviewing updates

On startup, wigolo checks skill copies recorded by another version. If the contents already match, it can update the receipt version. It leaves installed files alone, including project and global Windsurf rules, skill packs and their supporting files. An editor can save after the last check, even when a program replaces a file in one operation.

Changed packs keep their previous receipt and are checked again on later starts. Agents continue reading the existing copies until you update them. Run `wigolo skills list` in the project or use `--global` for user-level installs. An older copy matching its receipt can appear as `outdated`. A file with local changes can appear as `modified`.

Preview the action and destination for the pack and scope you want to update. For example, these commands preview a project pack and global Windsurf rules.

```bash
wigolo skills add wigolo-search --agent codex --dry-run
wigolo skills add --global --agent windsurf --dry-run
```

### Before writing to an agent folder

1. Save pending edits. Close editors and pause other tools that write to the same files. If another writer must stay active, stop at the preview.
2. Keep a separate copy of your skill folders and rules. Before `wigolo init`, also back up the selected agents’ configuration and instruction files.
3. Run the preview again after writers have stopped. It shows planned actions and paths only. Compare the files yourself before replacing custom content. Global Windsurf installation can replace the marked block and adjust nearby whitespace.
4. To install the reviewed skills, repeat the scoped command without `--dry-run`. Use `wigolo init` only for broader setup. A skills preview does not cover all setup changes.
5. Compare the result with your backup before resuming other writers. If an install was refused, inspect the folder and run the preview again. Avoid a blind retry with `--force`.

### Limits of concurrent saves

Both commands prepare new skill files before publishing them. On a filesystem with hard links and stable parent directories, a file that appears at a previously absent destination wins the race, even with `--force`. If linking fails, wigolo refuses that action. Earlier files in a partially published pack can remain in place. Wigolo leaves the pack receipt unchanged and keeps published files because deleting them could erase a later save.

This protection covers new skill files only. Explicit updates to existing files, including inserting a new block into an existing rules file, can still overwrite a save made after the last check. The same risk applies to other setup writes. Recording an identical copy as installed does not rewrite its contents.

### Linked pack directories

If the pack directory itself is a symbolic link, `wigolo skills add` refuses that pack even with `--force`. This includes dangling links. The preview and the install both return exit code 2 for a refusal. Other selected packs can still install. The skills step in `wigolo init` uses the same check.

Removing the link first would leave a gap where another writer could create files. Restoring the link over that directory could destroy those files. Wigolo leaves the link, its target and the pack receipt alone. The check cannot prevent another process from swapping directories after the final inspection. Keep the directory tree stable during installation.

1. Use `wigolo skills list` in the project, or add `--global` for a user-level pack. A linked pack appears as `managed-externally`.
2. Update the linked pack through the tool that owns it. For an independent copy, choose a different project with an unused pack path. Preview only the intended pack there, for example with `wigolo skills add wigolo-search --agent codex --dry-run`.
3. If the preview shows a new pack and other writers are paused, repeat the command without `--dry-run`. If you cannot keep writers paused or the path already contains a partial install, stop and review the files and receipts. Do not delete published files to restore an earlier link.

## Interop with the skills ecosystem

Packs are standard `SKILL.md`-format directories with `name`/`description` frontmatter — the same shape the broader npx `skills` ecosystem CLI manages, installed into the same per-agent directories. Both tools can manage the same tree: wigolo's adopt-and-upgrade path recognizes existing installs instead of fighting them, and packs installed by wigolo are visible to any tool that reads those directories.

[← Docs index](./README.md) · [Next: Plugins](./plugins.md)
