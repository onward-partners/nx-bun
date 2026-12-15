---
name: commit
description: Create a git commit for this repo with a message that follows .github/git-commit-instructions.md (emoji + CATEGORY + imperative subject, max 72 chars). Use when the user wants to commit, says "commit this", "commit the changes", or asks for a commit message (Commit erstellen, committen).
---

# Commit

Commits the current changes with a message that follows `.github/git-commit-instructions.md`.
That file is the single source of truth: read it first, every time, and follow it exactly.

## Steps

1. Read `.github/git-commit-instructions.md`.
2. Inspect the changes (in parallel): `git status`, `git diff` (staged + unstaged), `git log -5 --oneline`.
3. Stage only the files that belong to the change, by explicit path. Never `git add -A` / `git add .`.
   - Never stage secrets (credential or environment-variable files).
   - Never stage unrelated changes. If the diff holds several unrelated changes, make one commit per change.
4. Write the message following the rules below.
5. Commit with a single-line `-m "<subject>"` (one `-m`, nothing else). Never skip hooks (`--no-verify`), never amend or force-push unless the user asked.
6. If a hook fails: fix the cause, re-stage, create a NEW commit.
7. Show the final message (just the subject) and `git status`. Do not push unless asked.

## Format

`<emoji> <CATEGORY>: <imperative message>`

| Emoji | Category | Use for |
| --- | --- | --- |
| 📦 | NEW | something that did not exist before (feature, endpoint, component, file) |
| 👌 | IMPROVE | everything else: refactor, cleanup, rename, removal, styling, config/tooling |
| 🐛 | FIX | fixing broken behavior |
| 📖 | DOC | documentation-only |
| ⬆️ | DEPS | dependency upgrades only |
| 🚀 | RELEASE | version releases |
| 🤖 | TEST | tests only |

- Emoji and category are a fixed pair. Never mix, never use other emojis.
- Several categories fit → pick the main purpose.

## Rules

- Subject ≤ 72 characters (emoji included), imperative, no ending period.
- Describe only WHAT changed, concretely. Name what exactly changed; no bare "improve", "enhance", "update", "refactor".
- Never end with a purpose clause (`for …`, `to …`, `so that …`).
- Self-check: drop the last clause of the subject. If it still describes the change, drop it for real.
- The message is ONLY the subject line: no body, no second paragraph, no bullet list, no explanation, no comment under it.
- The "why" never goes into the commit; if it matters, it belongs in the PR description.
- No mention of AI/assistant, no generic summaries.

Good:

- `📦 NEW: add endpoint to retrieve a single scheduled release`
- `🐛 FIX: mask staying active after company drawer closes`
- `👌 IMPROVE: replace toSignal with toLazySignal`

Bad:

- `👌 IMPROVE: replace toSignal with toLazySignal for better clarity` (filler suffix)
- `✨ NEW: add PostHog integration` (wrong emoji)
- `🐛 IMPROVE: fix mask after drawer closes` (mismatch)
- `👌 IMPROVE: refactor code` (vague)

## Attribution

Only the attribution lines that the session's system reminder explicitly gives for commits may follow the subject (after a blank line).
Otherwise nothing follows the subject and there is no AI mention (rule above).
