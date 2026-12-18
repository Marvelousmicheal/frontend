# Issue #440 — Document creator onboarding from connection through registration

**GitHub:** https://github.com/SynapsVault/frontend/issues/440  
**Relevant source:** `README.md`

## Background

The README documents the architecture, tech stack, quick-start, and environment variables. What it does not consolidate is the full creator onboarding path: the sequence of milestones a creator must pass — from connecting a wallet through publishing a resource through platform verification through on-chain registration — along with which UI gates each step and what state the application tracks at each point.

Contributors and new creators currently have to piece this together from multiple files (`docs/BACKEND_SETUP.md`, `docs/session-expiry.md`, `docs/issue-429-verification-registration-milestones.md`). This document collects the full path in one place and explains the configuration milestones that must be met for the flow to work end-to-end.

## Acceptance criteria

Verify the configuration milestones for wallet connection, creator authentication, publication, and on-chain registration, covering the state each step produces and what the creator sees at each gate.

---

## The four milestones

```
1. Wallet connection
        │
        ▼
2. Authenticated session
        │
        ▼
3. Publish and await verification
        │
        ▼
4. On-chain registration
```

Milestones 1 and 2 are prerequisites for 3 and 4. Milestone 3 (verification) is a prerequisite for 4 (registration): a resource cannot be registered until the platform has verified it.

---

## Milestone 1 — Wallet connection

**What it does:** Establishes that the Freighter browser extension is installed and authorized to share a Stellar public address.

**How it works:**

The `useWalletConnection` hook calls into `@stellar/freighter-api`. On success, the wallet address (`G...`) is cached in `localStorage` under `synapsvault-wallet` and restored silently on subsequent page loads if Freighter still grants access to the origin.

**What the creator sees:**

A **Connect wallet** button in the navigation bar and sidebar. After connecting, the button is replaced by a short wallet address badge.

**Configuration required:**

- Freighter must be installed in the browser.
- The browser must allow Freighter to run on the frontend's origin.
- The frontend must be served over HTTPS in production (Freighter refuses non-secure origins).
- `VITE_NETWORK` must match the network the Freighter wallet is set to (`testnet` or `mainnet`). A mismatch does not block connection but causes transaction signing failures later.

**State produced:** `wallet.status === "connected"`, `wallet.address` holds the `G...` address.

**What wallet connection does not do:** It does not prove ownership of the address. A connected wallet does not issue a backend session token and cannot access creator endpoints.

---

## Milestone 2 — Authenticated session

**What it does:** Proves control of the connected wallet address through a signed challenge–response, issuing a server-side bearer token stored in `sessionStorage`.

**How it works:**

`authenticateWithWallet` in `src/lib/session.ts` runs a three-step flow against the auth proxy:

1. `POST /challenge` — backend issues a nonce tied to the wallet address.
2. The challenge string is signed by Freighter.
3. `POST /session` — backend verifies the signature and returns a bearer token with an expiry timestamp.

The token is stored as `session_token` in `sessionStorage` (tab-scoped, cleared on close) and automatically cleared when it expires. See `docs/session-expiry.md` for the full token lifecycle.

**What the creator sees:**

A **Sign in** button (or equivalent) that triggers the Freighter signing prompt. After signing, the **My Vault**, **Analytics**, and **Publish** UI becomes visible. Before sign-in these tabs are hidden from the navigation and their keyboard shortcuts are disabled.

**Configuration required:**

- `VITE_AUTH_PROXY_URL` must be set to a URL that implements the challenge/session endpoints. When this variable is unset or empty, `HAS_AUTH_PROXY` is `false` and every sign-in attempt immediately throws `"Wallet sign-in is not configured for this site."` without making a network request.
- The backend must have the challenge/session endpoints deployed. The current marketplace backend at `backend-1bhj.vercel.app` does not implement these endpoints — they are part of a separate optional auth service. Infrastructure setup alone does not add sign-in capability.
- The auth proxy's CORS policy must allow the frontend's origin.

**State produced:** `authState.authenticated === true`, `authState.token` holds the bearer token.

---

## Milestone 3 — Publish and await verification

**What it does:** Submits a new resource (link or file) to the backend, which queues it for AI-agent verification.

**How it works:**

`PublishModal` calls `publishLinkResource` or `publishFileResource` in `src/api/resources.ts`, which POST to `/resources` with the `x-api-key` header carrying the session token. The backend returns a `PublishResult`:

```ts
interface PublishResult {
  id: string;
  title: string;
  verificationStatus: string; // "pending" immediately after publish
  onchainStatus: string;      // "none" immediately after publish
}
```

The AI verification agent (`GET /agent/status`) processes queued resources asynchronously. While a resource is in `verificationStatus: "pending"`, the creator dashboard shows it in the table but the **Register** button is absent and the pending callout banner does not list it.

**What the creator sees:**

The **Publish** button in the sidebar and top bar (requires `isAuthenticated`). After submitting, a success screen on the modal shows the resource title and a message indicating verification is pending. The resource appears immediately in **My Vault** with a `pending` verification badge.

**Configuration required:**

- Milestone 2 must be complete (session token required for the `x-api-key` header).
- The backend's `/resources` POST endpoint must be live and able to reach the Supabase storage bucket (`SUPABASE_STORAGE_BUCKET=resources`).
- For file resources, the Supabase bucket must be a **private** bucket named `resources` (see `docs/BACKEND_SETUP.md` §1).
- For link resources, the submitted URL must use `http` or `https` — other schemes are rejected client-side.
- File uploads are limited to 50 MB client-side (`FILE_SIZE_LIMIT_BYTES` in `src/api/resources.ts`).
- The AI agent must be running and credentialed (`OPENROUTER_API_KEY`, agent Stellar identity) for verification to complete. A published resource stuck at `pending` indefinitely indicates the agent is not running or lacks credits.

**State produced:** Resource row with `verificationStatus: "pending"`, `onchainStatus: "none"`.

---

## Milestone 4 — On-chain registration

**What it does:** Submits a Soroban transaction to the vault registry contract that anchors the resource on-chain, producing an immutable on-chain record of the creator and price.

**How it works:**

`useRegisterResource` calls `prepareRegisterTx` (GET `/resources/:id/register/prepare`), which returns an unsigned Soroban XDR transaction. The creator signs it with Freighter. `submitRegisterTx` (POST `/resources/:id/register`) submits the signed XDR to the backend, which broadcasts it to the Stellar network via the Soroban RPC and updates `onchainStatus` to `"registered"`.

The `needsRegistration` predicate in `CreatorDashboard.tsx` gates the **Register** button:

```ts
verificationStatus === "verified" && onchainStatus !== "registered"
```

Resources in `pending` or `unverified` verification state never show a Register button. See `docs/issue-429-verification-registration-milestones.md` for the full state matrix.

**What the creator sees:**

Once `verificationStatus` reaches `"verified"`, a **Register** button appears in the resource row and the pending banner at the top of **My Vault** lists the resource. After successful registration, the row shows an on-chain link (Stellar Explorer) and the banner entry disappears.

**Configuration required:**

- Milestone 3 must be complete and the resource must have `verificationStatus: "verified"`.
- The backend must have `VAULT_REGISTRY_CONTRACT_ID` and `REGISTRY_CONTRACT_ID` set to the deployed Soroban contract address (`C...`).
- `SOROBAN_RPC_URL` must point to the Stellar RPC for the configured network (`https://soroban-testnet.stellar.org` for testnet).
- `REGISTRY_SECRET_KEY` must hold the secret seed of the registry admin identity — this signs the backend-side portion of the registration transaction.
- The Freighter wallet connected during registration must be the same wallet that published the resource (the creator's wallet). The contract associates the resource with the creator's public address.
- The creator's Freighter wallet must have enough XLM for transaction fees (a few stroop for testnet).

**State produced:** `onchainStatus: "registered"`, `onchainTxHash` populated with the Stellar transaction hash.

---

## End-to-end state summary

| Step | `wallet.status` | `authState.authenticated` | `verificationStatus` | `onchainStatus` |
|---|---|---|---|---|
| Before onboarding | `disconnected` | `false` | — | — |
| After Milestone 1 | `connected` | `false` | — | — |
| After Milestone 2 | `connected` | `true` | — | — |
| After Milestone 3 (publish) | `connected` | `true` | `pending` | `none` |
| After verification | `connected` | `true` | `verified` | `none` |
| After Milestone 4 (register) | `connected` | `true` | `verified` | `registered` |

---

## Related documents

| Document | Covers |
|---|---|
| `docs/BACKEND_SETUP.md` | Provisioning Supabase, OpenRouter, Stellar identities, contract deployment, Vercel variables |
| `docs/session-expiry.md` | Session token lifecycle, expiry handling, `VITE_AUTH_PROXY_URL` configuration |
| `docs/issue-429-verification-registration-milestones.md` | Verification/registration state matrix and dashboard display rules |
| `docs/issue-430-creator-action-listing-identity.md` | Accessible button labels for creator dashboard actions |
| `docs/issue-439-reproducible-testnet-checkout.md` | Buyer-side checkout procedure for testnet |
