# route-contract-diff

Find what changed on the same routes across two local web app versions. For Node 22 or newer.

```sh
npx route-contract-diff --before http://127.0.0.1:4173 \
  --after http://127.0.0.1:4174 --route / --route /pricing --format markdown
```

The CLI compares the HTTP status, first redirect destination, HTML title, and ordered H1/H2 text. It sends requests to literal HTTP loopback origins, follows no redirects, and inspects server HTML up to 2 MiB per route. The report reflects server HTML. Check client-rendered content and interactions in a browser.

`--format json` emits a versioned report for tooling. `--check` exits 1 if any route changed. Errors exit 2. Successful reports exit 0 without `--check`, and unchanged reports exit 0 with it.

Use two existing local servers or start two Git revisions with [commit-preview-pair](https://github.com/AnkitPandit120/commit-preview-tools/tree/main/packages/commit-preview-pair).
