# ore-format (Python)

A Python port of the ORE reference engine. The TypeScript engine in `engine/` is
the reference; this package produces the same output for the same file.

Not yet published. From a clone:

```bash
pip install ./python            # no dependencies
pip install "./python[pandas]"  # adds ore_format.frames
```

```python
import json
from ore_format import compute_all, lint, to_json

deal = json.load(open("examples/single-tenant-nnn.ore", encoding="utf-8"))
assert not [p for p in lint(deal) if p["severity"] == "error"]
out = compute_all(deal)
print(out["noi"]["year1NOI"])
print(to_json(out))   # the same text the reference engine writes
```

`compute_all` assumes a schema-valid file. On an invalid one the engines can
disagree: `engine/golden/invalid/enum-value-unknown.ore` gives `null` in
TypeScript and `0` in Python for `noiBridgeYear1.generalVacancy` and
`creditLoss`. The parity run skips files that fail the schema.

`lint()` checks cross-field rules only. Validate shape against `spec/schema/`
first: `compute_all` assumes a schema-valid file.

## Conformance

```bash
python -m unittest discover -s python/tests   # goldens and lint fixtures
npm run parity                               # both engines, every .ore file plus seeded variations
```

An engine change in TypeScript changes `engine.py` too.
