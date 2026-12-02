# Compare live commits

Open two committed versions of a web app on separate ports and connect what you see to the exact source diff. This repository includes an agent skill and two independently installable npm CLIs.

| Toolkit | Job |
| --- | --- |
| [compare-live-commits](skills/compare-live-commits/SKILL.md) | Guides an agent through setting up, checking, and reporting a before-and-after UI review |
| [commit-preview-pair](packages/commit-preview-pair) | Starts two isolated local previews and shows their Git diff |
| [route-contract-diff](packages/route-contract-diff) | Reports HTTP and server HTML changes across the routes you select |

## Run a comparison

From the root of a trusted npm project on macOS or Linux with Node 22 or newer:

```sh
npm install --no-save https://github.com/AnkitPandit120/commit-preview-tools/releases/download/v0.1.0/commit-preview-pair-0.1.0.tgz
npx commit-preview-pair HEAD~1 HEAD --diff-file ./preview.patch
```

Open the two printed URLs in your browser. Both sides are committed snapshots, so local working-tree changes remain separate. Keep this terminal open to keep the previews running. Ctrl+C stops the servers and removes their disposable checkouts.

In a second terminal:

```sh
npx --yes route-contract-diff@0.1.0 \
  --before http://127.0.0.1:4173 --after http://127.0.0.1:4174 \
  --route / --format markdown
```

Install the agent skill from this repository:

```sh
npx skills add AnkitPandit120/commit-preview-tools --skill compare-live-commits
```

Example request: “Compare HEAD~1 with HEAD live, open the same settings page on both, and show me the code behind the UI change.”

## See the result

The demo runs two committed versions of the same reservations UI. Its Git patch traces the heading change to `index.html` and the different seat count after clicking the button to `client.js`.

| Before | After |
| --- | --- |
| ![Earlier workshop waitlist after clicking View seats](docs/demo/before.png) | ![Later workshop reservations after clicking View seats](docs/demo/after.png) |

## Develop

```sh
npm ci
npm test
```
