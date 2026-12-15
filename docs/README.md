# ORE Documentation Site

The documentation site is built from the markdown in this repository; there is no
separate content copy. The normative spec lives in [`/spec`](../spec/).

```
npm ci
npm run docs:build    # writes site/ (gitignored)
npm run docs:check    # fails on any broken internal link or anchor in site/
```

- `docs/nav.json` lists the pages, their order in the sidebar, and the
  repository paths copied into the site as-is (the viewer, the built engine,
  the examples, `reference.html`, `llms.txt`, the JSON Schema files).
- `docs/build-site.mjs` renders each page with the repo's `marked` dev
  dependency. Relative `.md` links become `.html` links; links to files that are
  not part of the site (source code, the license) point at the file on GitHub.
- The pages are plain HTML and one stylesheet, with light and dark colors from
  `prefers-color-scheme`. No JavaScript is needed to read them.
- `.github/workflows/pages.yml` builds and link-checks the site on every pull
  request and publishes it from `main`.

To add a page, put the markdown file in the repository and add it to
`docs/nav.json`.
