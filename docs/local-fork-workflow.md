# Local & Fork-First Workflow

This repository supports working independently on a personal fork without waiting on upstream pull requests.

## Remotes

| Remote | Purpose | Push Policy |
|---|---|---|
| `origin` | Upstream read-only mirror (`graham1776/Open-Real-Estate`) | Disabled (`DISABLED-local-only`) |
| `fork` | Independent writable trunk (`kimberly-pc/Open-Real-Estate`) | Allowed |

Verify with:

```powershell
git remote -v
```

`origin` push must remain `DISABLED-local-only`.

## Branch Model

- **`kpc/main`** — Independent integration trunk. Start from `origin/main`, integrate tested feature branches (and selectively cherry-pick or merge `origin/main` updates when desired), and push to `fork`.
- **`kpc/<topic>`** — Feature branches based on `kpc/main` (or `origin/main` if intended for clean upstream cherry-pick).
- **`local/integration`** — Legacy local integration branch (pre-PR #139 base); kept for reference, superseded by `kpc/main` for new work.
- **`main`** — Untouched local tracking copy of upstream `origin/main`.

Never commit `research/models/` (third-party reference workbooks stay gitignored locally).

## Daily Workflow

### 1. Start or sync from `kpc/main`
```powershell
git fetch origin
git fetch fork
git checkout kpc/main
```

### 2. Pull selective upstream updates (when desired)
Review what moved upstream without automatically merging:
```powershell
git log --oneline kpc/main..origin/main
```
To bring in all upstream updates:
```powershell
git merge --no-ff origin/main
```
To pull a single upstream commit:
```powershell
git cherry-pick <sha>
```

### 3. Integrate a feature branch
```powershell
git checkout kpc/main
git merge --no-ff kpc/<topic>
```
Remember the parity rule from `CLAUDE.md`: any engine methodology change must update `excel/build_workbook.py` in the same change.

### 4. Verify before pushing to `fork`
```powershell
npm test
npm run excel:test
```
If LibreOffice (`soffice.exe`) is installed at `C:\Program Files\LibreOffice\program` and not yet on `PATH`:
```powershell
$env:PATH = "C:\Program Files\LibreOffice\program;$env:PATH"
npm run excel:test
```

### 5. Push to your fork (never `origin`)
```powershell
git push fork kpc/main
```

## Optional Path Back to Upstream

Because every feature lives in a clean commit or merge on `kpc/main`:

```powershell
git checkout -b upstream/<topic> origin/main
git cherry-pick <commit-sha>
```

Run `npm test` and `npm run excel:test` on `upstream/<topic>`, then push only to `fork` and open a PR if/when desired.
