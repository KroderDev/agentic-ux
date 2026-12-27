# Development skills

These are contributor instructions, never inputs to a tester session. Before opening a new OpenCode session, run `sha256sum -c .agents/skills.sha256` at the repository root. Check `opencode debug skill` for the three names below with locations inside this checkout's `.agents/skills/`.

| Name | Use | Reviewed source |
| --- | --- | --- |
| `tdd` | Test behavior first | [mattpocock/skills](https://github.com/mattpocock/skills/tree/c00d7366b32ef2322bdf338c32962d7599c189d9/skills/engineering/tdd), GitHub-verified commit, MIT |
| `kiss` | Simplify code and review changes | [JordanCoin/codingskills](https://github.com/JordanCoin/codingskills/tree/d990b56b72f3f4203c13d1ef40e815893d9e7c54/skills/kiss), unsigned commit, MIT |
| `adr` | Record design decisions | [Project-authored instructions](../.agents/skills/adr/SKILL.md) |

The upstream files and their root licenses were read in full and matched to Git blobs at the linked revisions. Only Markdown, display metadata and licenses are included. No third-party installer is needed. KISS has no verified author signature; its hash identifies the inspected text only. Project rules take precedence. References to related skills, context files and network tools do not authorize their use or installation.

For updates, review the upstream owner, signature status, license, entire diff and file inventory. Reject executable files, symlinks, hidden instructions and requests for credentials or unrelated access. Change the pin and checksums together in a reviewed PR. Never regenerate checksums just to resolve a mismatch.
