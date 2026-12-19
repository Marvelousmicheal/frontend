# Documentation index

Entry point for the `docs/` directory: what each document covers and where to look first.

## Setup and operations

| Document | Covers |
|---|---|
| [BACKEND_SETUP.md](./BACKEND_SETUP.md) | Provisioning the backend the frontend depends on: storage, AI verification agent, Stellar identities, contract deployment, deployment variables |

## Issue reference documents

Each `issue-NNN-*.md` file documents one tracked issue end to end: background rooted in the actual source, the issue's acceptance criteria, current behaviour, and the concrete change or verification procedure that satisfies it.

| Document | Issue | Covers |
|---|---|---|
| [issue-429-verification-registration-milestones.md](./issue-429-verification-registration-milestones.md) | [#429](https://github.com/SynapsVault/frontend/issues/429) | Verification and on-chain registration state matrix |
| [issue-430-creator-action-listing-identity.md](./issue-430-creator-action-listing-identity.md) | [#430](https://github.com/SynapsVault/frontend/issues/430) | Accessible labels for creator dashboard actions |
| [issue-431-defer-sw-reload-during-signing-uploads.md](./issue-431-defer-sw-reload-during-signing-uploads.md) | [#431](https://github.com/SynapsVault/frontend/issues/431) | Deferring service-worker reloads during signing and uploads |
| [issue-432-settle-repeated-pwa-update-requests.md](./issue-432-settle-repeated-pwa-update-requests.md) | [#432](https://github.com/SynapsVault/frontend/issues/432) | Settling repeated PWA update prompts |
| [issue-433-verify-lazy-routes-pwa-update.md](./issue-433-verify-lazy-routes-pwa-update.md) | [#433](https://github.com/SynapsVault/frontend/issues/433) | Verifying the new shell and lazy routes load after a production PWA update |
| [issue-434-translation-parity-pull-requests.md](./issue-434-translation-parity-pull-requests.md) | [#434](https://github.com/SynapsVault/frontend/issues/434) | Running translation parity checks on pull requests |
| [issue-435-docker-ci-api-proxy-fixture-backend.md](./issue-435-docker-ci-api-proxy-fixture-backend.md) | [#435](https://github.com/SynapsVault/frontend/issues/435) | Exercising the production `/api` proxy in Docker CI with a fixture backend |
| [issue-436-smoke-test-production-catalog-locales.md](./issue-436-smoke-test-production-catalog-locales.md) | [#436](https://github.com/SynapsVault/frontend/issues/436) | Smoke-testing the production catalog in both supported locales |

## Conventions

- New issue documents are named `issue-NNN-short-slug.md` and placed in this directory.
- Each document starts with the issue number and title, links the GitHub issue, and lists the relevant source files.
- Sections follow the established order: Background, Acceptance criteria, Current behaviour, What needs changing, and a Related documents table pointing at sibling docs.
- Verify every referenced source path and claim against the repository before committing; documents describe behaviour at the revision they were written against and note that revision where it matters.
