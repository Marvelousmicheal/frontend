# Issue #437 — Report bundle budget overruns in the CI job summary

**GitHub:** https://github.com/SynapsVault/frontend/issues/437  
**Relevant source:** `.github/workflows/ci.yml`, `scripts/check-bundle-size.mjs`

## Background

The CI pipeline runs `node scripts/check-bundle-size.mjs` after every production build to enforce three gzipped JavaScript budgets:

| Budget | Limit |
|---|---|
| Initial JS (entry + modulepreloads) | 250 KB gz |
| Any single chunk | 800 KB gz |
| Total JS (all chunks combined) | 1 MB gz |

The script already exits with code 1 when a budget is breached, which fails the `build` job. It also already writes a summary table to `$GITHUB_STEP_SUMMARY` when that environment variable is set — but that summary only records the current sizes. When a breach occurs, the job log shows `::error::` lines from the script, while the step summary shows only the passing metrics table with no mention of which chunks exceeded their limits or by how much.

A developer looking at the failed run's summary panel therefore gets no actionable information: they must open the full job log, search for the error lines, and cross-reference chunk names manually.

## Acceptance criteria

Force a budget breach and confirm the step summary includes the affected chunk names, their actual sizes, and the applicable limits.

Concretely:

- When one or more budgets are breached, the step summary must list each offending chunk alongside its gzipped size and the budget it exceeded.
- The existing passing summary table (Initial JS / Total JS / Largest chunk) must still appear, so a green run is unchanged.
- The breach report must be visible in the GitHub Actions **Summary** tab without opening the raw log.

## Current behaviour

`check-bundle-size.mjs` appends to `$GITHUB_STEP_SUMMARY` unconditionally after all checks run:

```js
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "### Bundle size",
      "| Metric | Gzipped | Budget |",
      "| --- | --: | --: |",
      `| Initial JS | ${fmt(initial)} | ${fmt(BUDGETS.initial)} |`,
      `| Total JS | ${fmt(total)} | ${fmt(BUDGETS.total)} |`,
      `| Largest chunk | ${fmt(chunks[0].size)} | ${fmt(BUDGETS.chunk)} |`,
      "",
    ].join("\n"),
  );
}
```

Errors are only reported to `console.error` via the `fail()` helper, which emits `::error::` workflow commands. Those appear in the **Annotations** panel and log but not in the **Summary** tab.

The script does not accumulate breach details for later summary output — `fail()` logs immediately and sets a flag, discarding the structured data needed to build a summary section.

## What needs changing

### `scripts/check-bundle-size.mjs`

Collect breach details in an array instead of (or in addition to) logging them immediately, then append a breaches section to `$GITHUB_STEP_SUMMARY` before exiting.

**Suggested data structure:**

```js
const breaches = [];
// replace direct fail() calls with structured collection, e.g.:
if (size > BUDGETS.chunk) {
  breaches.push({ name, actual: size, budget: BUDGETS.chunk, label: "Chunk" });
  failed = true;
}
// similar for initial and total
```

**Suggested summary output when breaches exist:**

```
### Bundle size ⚠️ Budget exceeded

| Metric | Gzipped | Budget |
| --- | --: | --: |
| Initial JS | 212.40 KB | 250.00 KB |
| Total JS   | 982.10 KB |   1.00 MB |
| Largest chunk | 801.33 KB | 800.00 KB |

#### Overruns

| Chunk | Actual | Budget |
| --- | --: | --: |
| vendor-BxD3kR9q.js (chunk) | 801.33 KB | 800.00 KB |
```

When no breaches occur the heading stays `### Bundle size` and no overruns table is appended, keeping the green-run summary identical to today.

### Verifying the fix

To exercise the breach path locally without permanently increasing a bundle:

1. Temporarily lower a budget constant in the script, e.g. set `chunk: 1 * KB`.
2. Run `npm run build && node scripts/check-bundle-size.mjs`.
3. Redirect a mock `GITHUB_STEP_SUMMARY` file and inspect its contents:
   ```sh
   GITHUB_STEP_SUMMARY=/tmp/summary.md node scripts/check-bundle-size.mjs
   cat /tmp/summary.md
   ```
4. Confirm the overruns table appears and lists the correct chunk name, actual size, and limit.
5. Restore the original budget constant.

In CI, the actual `$GITHUB_STEP_SUMMARY` path is set by the runner. After merging, trigger the build job on a branch that has an artificially lowered budget, confirm the **Summary** tab shows the overruns table, then revert.

### No workflow changes required

The `build` job already passes `GITHUB_STEP_SUMMARY` to the step environment automatically (GitHub Actions sets it for all steps). No changes to `ci.yml` are needed — only the script changes.

## Scope note

The circular-import check and secret-scan sections of the script use the same `fail()` helper. Those failure modes produce a single boolean outcome rather than a list of sized objects, so they do not need a structured summary table. A one-line callout (`> ⚠️ Circular import detected: vendor.js → react-vendor.js → vendor.js`) appended to the summary is sufficient and consistent with the existing `::error::` output.
