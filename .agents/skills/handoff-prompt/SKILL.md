---
name: handoff-prompt
description: >-
  Compact the current conversation into a single ready-to-copy handoff prompt
  for another thread, model, or AI agent. Use when the user asks for a handoff
  prompt, resume prompt, or copy-paste continuation message.
argument-hint: "Optional focus for the next session"
---

# Handoff Prompt

Compact the current conversation into a single, ready-to-copy prompt so a fresh
agent or thread can seamlessly continue the work with minimal token overhead.

## Rules

1. **Zero tool calls & no file writes:** Do NOT run shell commands, read extra files, or write any handoff file (neither in the workspace nor in `/tmp`). Rely strictly on the current conversation context.
2. **Tailor to user focus:** If the user specifies what the next session should focus on, keep only context relevant to that focus and trim unrelated details.
3. **No duplication:** Never paste contents already captured in specs, plans, ADRs, issues, PRs, commits, or diffs—reference them by exact file path, commit SHA, or URL so the next agent reads only what it needs.
4. **Redact sensitive data:** Never include API keys, tokens, passwords, private keys, or personally identifiable information. Replace any sensitive value with `[REDACTED]`.
5. **Freshness disclaimer:** Start the prompt with the current date and time, and instruct the next agent that every claim was true at that timestamp and may have moved on—verify live state (git branch/status, files, PRs, issues, tests) before acting.
6. **Single copy-paste block:** Output the entire prompt inside **one** fenced `text` code block with no wrapper text inside the block that requires manual editing. Match the language of the user's request.

## Prompt Structure

Include only sections that have real signal (omit empty sections):

- **Timestamp & Staleness Note:** Current date/time (`YYYY-MM-DD HH:MM TZ`) + brief reminder to verify live state before acting.
- **Next Focus / Goal:** The exact task, question, or decision to pick up next.
- **References (Read First):** Exact file paths (e.g., `AGENTS.md`, `docs/STATE.md`, `docs/TASKS.md`), commit SHAs, PRs, or URLs.
- **Done & Key Constraints:** Concise bullets of completed work and user decisions/boundaries that must be respected.
- **Open Blockers / Pitfalls:** Failed approaches, gotchas, or pending decisions to avoid repeating work.
- **Suggested Skills:** Exact names of relevant skills the next agent should load/use (omit if none apply).
- **Done Criteria:** Expected verification checks or end-of-task updates (if applicable).
