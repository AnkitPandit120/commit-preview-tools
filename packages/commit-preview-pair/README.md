# commit-preview-pair

See two Git commits live on separate local ports, with an exact code diff to explain what changed. For Git repositories with an npm app and Node 22 or newer. Live previews work on macOS and Linux.

```sh
npx commit-preview-pair HEAD~1 HEAD --diff-file ./preview.patch
```

Open the two URLs printed after READY. They default to ports 4173 and 4174. Pass `--before-port` and `--after-port` to customize them. Ctrl+C shuts down both servers and removes the generated worktrees.

The default mode launches a Vite-compatible npm dev script with a loopback host and strict port selection. Use `--script <name>` to choose another npm script or `--mode env` for a script that reads HOST and PORT. Set `--app-dir` for nested apps. The tool runs `npm ci --ignore-scripts` in each app by default, using its committed lockfile. Use `--no-install` for a project that starts without installation. Add `--health-path` if a page other than the root is the readiness check.

Both sides use temporary detached worktrees. Untracked files such as local environment files are not copied from the current checkout. Run only revisions you trust and configure local test data separately when the project needs it. The generated worktrees are disposable.

Use `--code-only` for the exact commit diff without starting apps. The optional patch filename must be unused. `--help` lists all options.

[Agent skill and companion route checker](https://github.com/AnkitPandit120/commit-preview-tools)
