---
name: adr
description: Use when proposing or reviewing changes to runtime, isolation, evidence handling, contracts or release policy.
---

# Record a decision

1. Read related records in `docs/adr/`. For a consequential decision, create the next `NNNN-short-name.md`. Never recycle a number or overwrite an accepted decision.
2. Write the status, problem and constraints. Compare the simplest viable options and name the trade-off that decides between them.
3. State who owns the behavior, what crosses each boundary, and how to verify it. Address compatibility, migration and rollback when contracts change.
4. Link the record from the PR. Cross-reference superseded decisions by number and explain how readers can identify the active one.
