---
applyTo: "**"
excludeAgent: "cloud-agent"
---

# Code review

Write findings and summaries in Simplified Chinese. Report defects introduced or worsened by the diff, with the affected line, trigger, impact, and a fix direction. Use the [repository review rules](../../AGENTS.md#code-review-rules) and the instructions that apply to the changed files.

For IPC and resource lifetime changes, check ownership before flagging missing cleanup. A once-per-process subscription is valid. A component or composable cleans up its own handler on disposal.
