---
name: dockhub-session-handoff
description: >-
  Mandatory end-of-session and model-switch handoff procedure. Use before ending work,
  switching AI agents/models, or moving to another machine.
---

# Dockhub Session Handoff Runbook

Execute these steps before ending a session or handing off to another agent, model, or computer:

1. **Verify Touched Code:**
   - Run relevant verification commands (`make check`, or component-specific lint, typecheck, and test targets).
   - Confirm `git diff` contains zero real secrets, `.env` files, or unintended debug artifacts.

2. **Update Backlog (`docs/TASKS.md`):**
   - Mark completed items `[x]` only when their Definition of Done is verified.
   - Mark partially completed items `[~]` and blocked items `[!]` with a brief note.

3. **Update Living Snapshot (`docs/STATE.md`):**
   - Keep `docs/STATE.md` concise (one page).
   - Update: *Last Updated*, *Active Milestone*, *Active Branch*, *Recently Completed*, *In Progress* (with exact file paths), *Blockers / Open Decisions*, and *Next Concrete Action*.

4. **Commit Cleanly:**
   - Use Conventional Commits (`<type>(<scope>): <summary>`).
   - If handing off mid-task on a feature branch, use `wip(<scope>): <summary> [M#-##]`.
   - Remind the user of the exact branch/commit state so the next session can resume with:
     *"Read `AGENTS.md`, `docs/STATE.md`, and `docs/TASKS.md`, then continue the next active task."*
