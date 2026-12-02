---
name: compare-live-commits
description: Compare an older Git commit, tag, or branch with another revision by running both UIs on separate local ports and reviewing the exact source diff. Use for before-and-after UI reviews, regression triage, or checking how a historical version behaved.
---

# Compare live commits

Resolve the two revisions to commit IDs. Use HEAD as the newer side if the user only names the older one. HEAD represents committed content. If the user asks to include uncommitted work, run their current checkout in place when appropriate and label it as the working tree. Keep their changes intact.

Inspect the two revisions for the package manager, app directory, start command, local data needed, and a route both versions can serve. Start only code from a repository and revision the user intends to run. Use the project's normal development settings and loopback URLs. Keep the ports distinct.

## Start both versions

For an npm project on macOS or Linux, run the pinned CLI in an ongoing terminal:

```sh
npx --yes commit-preview-pair@0.1.0 HEAD~1 HEAD --diff-file ./preview.patch
```

The default launcher passes Vite's host and strict port flags. For a script that reads HOST and PORT, use `--mode env`. Use `--app-dir` for a nested npm app, `--script` for a custom npm script, and `--before-port` and `--after-port` when the defaults are occupied. The CLI installs with `npm ci --ignore-scripts`; use the project's documented setup when a different package manager, install mode, or build is needed. Use a fresh destination for the patch.

For other stacks, use two detached `git worktree add --detach` checkouts. Start each revision with its own package manager and explicit local port. Keep a record of the commands, paths, and server handles. Use `git diff --no-ext-diff --no-textconv OLD NEW --` for the exact commit comparison.

## Review

- Wait for both URLs to serve the intended routes before reporting them as live. Give the user the two URLs, their commit IDs, and the code diff location.
- Compare the same routes, viewport, and local test state. Record one observable before-and-after change and the files that explain it. Use screenshots when the browser is available and mark any area you could not verify.
- For a quick server-side check, use `npx --yes route-contract-diff@0.1.0 --before http://127.0.0.1:4173 --after http://127.0.0.1:4174 --route / --format markdown`. It checks status, first redirect, and HTML title and H1/H2 headings. Use the browser for rendered client-only UI and interactions.
- Keep the servers running when the user wants to inspect them. End a CLI session with Ctrl+C, or stop only the processes you started and remove only the temporary worktrees you created.
