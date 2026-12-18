# Contributing to ORE

Thanks for your interest. ORE is pre-v0.1 and moving fast; the most valuable
contributions right now are **real-world edge cases** — lease structures, expense
arrangements, and underwriting conventions the schema cannot yet express cleanly.

## Ways to contribute

- **File an issue** describing a lease or deal structure the format can't represent.
  Anonymize everything; never include identifiable tenant or deal data.
- **Schema PRs:** changes to `spec/schema/` must update the data dictionary
  (`spec/data-dictionary.md`) in the same PR, and must keep every file in
  `examples/` validating.
- **Engine PRs:** every calculation change must keep the
  golden-file test suite passing, or update the golden files with a clear
  justification in the PR description (`npm run golden:update -- --reason "..."`; it refuses
  to run without a reason and prints the changed keys per golden). A change that moves outputs must also update the Excel
  workbook generator (`excel/build_workbook.py`) so `npm run excel:test` passes;
  the workbook is a second conforming implementation and is held to the goldens.

## How issues are organized

The [roadmap issue](https://github.com/graham1776/Open-Real-Estate/issues/56) shows
what is planned now, next and later.

| Label | Meaning |
|---|---|
| `v0.2` | Planned for the next release. No release label means not scheduled, which is not a no. |
| `decision` | A choice about the format that the maintainer has to make. Argue the case in the issue; building waits on the call. |
| `good first issue` | Small and self-contained. |
| `help wanted` | Scoped and open to anyone. Comment first so two people do not build the same thing. |
| `spec` `engine` `viewer` `excel` `tooling` `ai` `docs` `ecosystem` | Which part of the project. |

A change to the schema starts as a **format proposal** issue, not a pull request:
agree the shape first, then build it. Bug fixes, docs and anything labelled
`help wanted` can go straight to a pull request.

## Ground rules

1. **Positioning discipline.** No contribution — code, docs, comments, examples —
   may name, reference, or imply displacement of any commercial software vendor or
   product. The project does not import, convert, or interoperate with proprietary
   file formats. The case for ORE is affirmative.
2. **No real confidential data.** Example files must be anonymized or synthetic.
3. **Spec changes are deliberate.** Pre-1.0, the maintainer decides; arguments are
   welcome, design-by-committee is not. See [GOVERNANCE.md](GOVERNANCE.md).

## Development

The reference engine is TypeScript (Node ≥ 20). Repo layout is described in the
[README](README.md). Before opening a PR, run `npm install && npm test`: it builds
the engine, validates every example, and reproduces every golden output.

Good places to start: the open issues, and the gap backlog in
[`spec/coverage.md`](spec/coverage.md) (items G3, G6, G9, G10, G12 are scoped and
self-contained).

## License

By contributing, you agree your contributions are licensed under [Apache 2.0](LICENSE).
