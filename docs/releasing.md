# Releasing to npm

Two packages are published, in lockstep, from this repository:

| Package | Directory | What it is |
|---|---|---|
| `@ore-format/engine` | `engine/` | The reference calculation engine (ESM, with types). No runtime dependencies. |
| `@ore-format/cli` | `validator/` | The `ore` command. Depends on the engine; bundles the JSON Schemas. |

The repository root is a private npm workspace (`engine` and `validator`), so
`npm ci` links the CLI to the in-repo engine and a clone behaves like an install.

## What the packages contain

- **Engine tarball:** `dist/index.js`, `dist/index.d.ts`, `dist/types.js`,
  `dist/types.d.ts`, `README.md`, `LICENSE`, `package.json`.
- **CLI tarball:** `cli.mjs` and the three modules it imports, the eight
  `schema/*.schema.json` files, `README.md`, `LICENSE`, `package.json`.
  The schemas are copied from `spec/schema/` by the `prepack` script
  (`validator/pack-prepare.mjs`) and removed again by `postpack`;
  `validator/schema/` is git-ignored, so `spec/schema/` stays the only source.
- The CLI imports the engine as `@ore-format/engine` (a normal dependency), and
  reads schemas from its own `schema/` folder when installed, from
  `spec/schema/` in a clone.
- Not in the packages: the Excel workbooks (about 7 MB each). `ore excel` needs
  a clone of the repository and says so when run from an installed package.

Check the contents any time with:

```bash
npm run build
npm pack --dry-run -w engine
npm pack --dry-run -w validator
```

## Versioning policy

- Both packages share one version, and it equals the format version line the
  engine implements (today `0.1.0`; `ENGINE_VERSION` in `engine/src/index.ts`
  is the same number).
- Semantic versioning. While the format is `0.x`, a minor bump may change the
  schema or engine outputs; a patch bump is fixes only.
- A release bumps four places in one commit: `engine/package.json`,
  `validator/package.json` (including its `@ore-format/engine` dependency),
  `ENGINE_VERSION`, then `npm install` to refresh the lockfile and
  `npm run build` to refresh `engine/dist`. The release workflow refuses to
  publish if the tag, both package versions and `ENGINE_VERSION` disagree.
- Pre-releases (`v0.2.0-rc.1`) need the same number in all four places, and
  must be published by hand with `--tag next` rather than by the workflow.

## What the maintainer must do (once)

1. **Confirm the `@ore-format` scope on npm.** Sign in to the npm account that
   will own the project. Check that `@ore-format` is free
   (`npm view @ore-format/engine` should say 404) and create an organization
   named `ore-format` (a free organization is enough for public packages).
   If the name is taken, pick another scope and tell us: the `name` fields,
   the CLI's dependency, imports in `validator/cli.mjs` and the docs change.
2. **Turn on two-factor authentication** for the account (npm requires it for
   publishing under an organization).
3. **Create an automation token.** npm, Access Tokens, Generate New Token,
   "Granular" (or "Automation"), read and write, scoped to the `@ore-format`
   packages. Copy it once.
4. **Add the repository secret.** GitHub, repository Settings, Secrets and
   variables, Actions, New repository secret, name `NPM_TOKEN`, value the token.
   (Tokens never go in the repository, issues or chat.)
5. **Land this change**, then pick the release commit on `main` with a green
   `test` run.

## What the maintainer does for each release

1. Confirm the four version places (above) match the version you want and that
   `npm test` passes on `main`.
2. Tag and push:

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. Watch the `release` workflow. It checks the tag against the versions, runs
   `npm test`, checks the generated files are current, publishes the engine and
   then the CLI with provenance, and finally runs
   `npx @ore-format/cli validate examples/single-tenant-nnn.ore` from the
   registry.
4. If the first publish of a package fails after the engine went out, fix the
   cause and publish the CLI by hand; never re-publish the same version (npm
   forbids it), bump the patch instead.
5. Update the install lines in the README files when you are ready to announce
   (the README install lines say "once published").

The workflow does not run on pull requests, only on tags shaped like `v1.2.3`.

## What was verified, and what was not done

Verified locally by the preparation change:

- `npm test` passes.
- `npm pack --dry-run` for each package lists exactly the files above.
- A real `npm pack` of both, installed into an empty project: `ore validate`
  passes an example file and the whole `examples/` folder, fails a malformed
  file with exit 1, `ore init` and `ore summarize` work, and importing
  `@ore-format/engine` computes a deal.

Not done, by design:

- Nothing has been published, no npm account was logged in, and no token exists.
- No tag was created and no GitHub secret was set.
- The release workflow itself has not run: its first real run is the tag push.
- The scope name's availability was not checked against the registry.
- Excel workbooks are not published to npm.
