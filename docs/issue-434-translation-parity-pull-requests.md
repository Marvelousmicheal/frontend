# Issue #434 — Run translation parity checks on pull requests

**GitHub:** https://github.com/SynapsVault/frontend/issues/434  
**Relevant source:** `.github/workflows/ci.yml`, `scripts/check-i18n-parity.mjs`, `package.json`, `src/i18n/`

## Background

The app ships exactly two locales, `en` and `es` (`SUPPORTED_LANGUAGES` in `src/i18n/config.ts`), with messages checked in at `src/i18n/locales/en.json` and `src/i18n/locales/es.json`. Both files are statically imported into the bundle, and i18next runs with `fallbackLng: "en"`, so a key present in English but missing from Spanish degrades silently: the Spanish UI renders the English string and nothing else indicates a gap.

To catch this, `scripts/check-i18n-parity.mjs` flattens both files into leaf key paths (e.g. `app.tab_leaderboard`), diffs them against the English baseline, prints every `missing in …` / `extra in …` key, and exits with code 1 on any mismatch. It is wired into local tooling as `npm run i18n:check` and included in the aggregate `npm run check` script.

The gap is CI: the `test` job in `.github/workflows/ci.yml` runs lint, typecheck and unit tests, and the `build` job runs bundle budgets and secret scanning — but neither job runs the parity check. A pull request that adds an English key without the Spanish counterpart passes CI today; only a developer who remembers to run `npm run check` locally would notice.

## Acceptance criteria

Remove a Spanish key in a fixture and verify the existing parity command fails the pull request job.

Concretely:

- CI runs `npm run i18n:check` (equivalently `node scripts/check-i18n-parity.mjs`) on every pull request targeting `main` or `dev`.
- A branch that deletes a key from `src/i18n/locales/es.json` makes the CI job fail, with the missing key visible in the job log/annotations.
- Restoring the key makes the same job pass; no other CI behaviour changes.

## Current behaviour

The `test` job ends at unit tests:

```yaml
      - name: Lint
        run: npm run lint

      - name: Type check
        run: npm run typecheck

      - name: Run tests
        run: npm test
```

The parity script already has the right failure semantics — non-zero exit, per-key stderr messages:

```js
for (const key of missing) console.error(`missing in ${otherPath}: ${key}`);
for (const key of extra) console.error(`extra in ${otherPath}: ${key}`);

if (missing.length || extra.length) {
  console.error(`Locale key mismatch: ${missing.length} missing, ${extra.length} extra.`);
  process.exit(1);
}
```

and the npm alias already exists (`"i18n:check": "node scripts/check-i18n-parity.mjs"`), so no script changes are required — only workflow wiring.

## What needs changing

### `.github/workflows/ci.yml`

Add one step to the `test` job (it already installs dependencies with `npm ci` and needs no build artifacts):

```yaml
      - name: Check translation parity
        run: npm run i18n:check
```

Place it after the existing checks (order is not load-bearing). The step needs Node and the repository checkout only; both are present in the job.

Two options deliberately not taken:

- Running parity in the `build` job instead — valid, but slower feedback and the check does not depend on a build.
- Extending the script to tolerate missing keys — contrary to the issue; silent fallback to English is exactly what the check exists to prevent.

### Verifying the fix locally (the "fixture")

The parity script accepts optional path arguments, so the failure can be exercised without touching the real locale files:

```sh
# 1. Copy the real locales to throwaway fixture files
cp src/i18n/locales/en.json /tmp/base.json
cp src/i18n/locales/es.json /tmp/other.json

# 2. Remove one key from the Spanish fixture (node makes the JSON edit safe)
node -e "const fs=require('fs');const p='/tmp/other.json';const j=JSON.parse(fs.readFileSync(p,'utf8'));delete j.app.tab_leaderboard;fs.writeFileSync(p,JSON.stringify(j,null,2));"

# 3. Run parity against the fixtures — must exit 1 and list the removed key
node scripts/check-i18n-parity.mjs /tmp/base.json /tmp/other.json
echo "exit=$?"   # expect exit=1 and: missing in /tmp/other.json: app.tab_leaderboard

# 4. Unmodified pair still passes
npm run i18n:check   # expect: Locale keys match (N keys). exit 0
```

### Verifying the fix in CI

1. On the branch that adds the CI step, open a PR against `dev` (or `main`) and confirm the new **Check translation parity** step runs and passes.
2. On the same branch, temporarily delete a key from the real fixture locale file (`src/i18n/locales/es.json`) — e.g. remove the `language.switch_to` entry — and push.
3. Confirm the `test` job fails at the parity step and the log shows `missing in src/i18n/locales/es.json: language.switch_to` plus the `Locale key mismatch: 1 missing, 0 extra.` summary.
4. Restore the key (`git checkout -- src/i18n/locales/es.json`), push again, and confirm the job goes green. The temporary deletion must not survive into the merged change.

## Scope note

The parity script compares key sets, not translation content — an empty or placeholder Spanish value still passes. The script's optional `base.json`/`other.json` arguments are what make the fixture-based verification above possible without modifying checked-in locales. Related hardening (out of scope here): asserting that interpolated values referenced by shared keys exist in both locales, and extending parity to any future locale beyond `en`/`es`.

## Related documents

| Document | Covers |
|---|---|
| `docs/testing-language-effects.md` | Unit-testing language side effects (`<html lang>`, storage persistence) |
| `docs/issue-436-smoke-test-production-catalog-locales.md` | Runtime smoke test of localized controls in the built app |
| `docs/issue-437-bundle-budget-ci-job-summary.md` | Pattern used for other CI-enforced checks |
