# Issue #439 — Document a reproducible testnet checkout

**GitHub:** https://github.com/SynapsVault/frontend/issues/439  
**Relevant source:** `README.md`

## Background

The existing backend setup guide (`docs/BACKEND_SETUP.md`) covers infrastructure provisioning end-to-end: Supabase, OpenRouter, Stellar CLI identity creation, contract deployment, database migrations, and Vercel environment variables. What it does not cover is how to reproduce a purchase transaction against that testnet environment and verify the receipt — the buyer-side checkout flow — in a way that another contributor can follow step by step.

A testnet checkout involves several moving pieces: a funded test wallet, the correct Stellar network, a listed resource priced in testnet USDC, and the receipt endpoint on the backend. Any one of them being misconfigured produces a silent failure (payment declined, delivery error, missing receipt) that is difficult to distinguish from an application bug without a known-good reference procedure.

## Acceptance criteria

Document fixture setup, wallet network configuration, the purchase itself, and receipt verification against a disposable testnet environment such that another contributor can reproduce a successful checkout from scratch.

The procedure must cover:

- Provisioning a funded testnet buyer wallet separate from the creator/agent identities.
- Ensuring the wallet is on Stellar testnet, not mainnet.
- Identifying a suitable listed resource (or publishing a fixture one) to buy.
- Executing the purchase through the BuyModal UI.
- Verifying the on-chain settlement and the backend receipt independently.

## Prerequisite: a working testnet backend

This document assumes `docs/BACKEND_SETUP.md` has been completed: the backend is deployed, `/resources` returns a JSON array, and at least one resource is listed with `verificationStatus: "verified"`. If the catalog is empty, publish a fixture resource first (see the **Fixture resource** section below).

---

## Step 1 — Provision a funded buyer wallet

The buyer wallet must be distinct from the `synaps-agent` and `synaps-registry` identities created during backend setup.

### Freighter (browser extension)

1. Install the [Freighter browser extension](https://www.freighter.app/) if not already installed.
2. Create a new account or add a new account within an existing Freighter wallet. Note the new account's public address (`G...`).
3. In Freighter's network selector, choose **Testnet**. Confirm the network label shows "Testnet" before proceeding — the app reads `VITE_NETWORK` at build time but the wallet signs for the network it is currently connected to, and a mismatch causes x402 payment rejection.

### Fund with Friendbot

Testnet accounts require an on-chain activation (minimum balance) and testnet XLM for transaction fees. Fund the new account via Friendbot:

```
https://friendbot.stellar.org/?addr=YOUR_G_ADDRESS
```

This credits the account with 10 000 XLM. No registration or login required.

### Obtain testnet USDC

SynapsVault prices resources in testnet USDC. The backend defaults to the Stellar testnet USDC contract when `USDC_CONTRACT_ID` is unset (see `src/config.ts` in the backend repository). To add testnet USDC to the buyer wallet, use the Stellar testnet anchor or swap a small amount of XLM via a testnet DEX (Stellar Laboratory or LOBSTR testnet). The exact method depends on the testnet anchor configuration active at the time; the [Stellar testnet USDC issuer](https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/assets) documentation covers the canonical approach.

A buyer wallet with 1–10 USDC is sufficient for a typical testnet resource price.

---

## Step 2 — Fixture resource (if the catalog is empty)

If `/resources` returns `[]`, publish a cheap fixture resource to have something to buy.

1. Connect a **creator** wallet (a wallet tied to a publisher account in the backend) to the frontend.
2. Sign in via wallet authentication (requires `VITE_AUTH_PROXY_URL` to be configured; see `docs/session-expiry.md`).
3. Open **My Vault → Publish** and fill in:
   - Title: any string, e.g. `Testnet fixture`
   - Type: Link
   - URL: `https://example.com` (a public URL is sufficient for a testnet checkout)
   - Price: `0.01` (minimum to exercise the payment path)
4. Submit and wait for `verificationStatus` to reach `"verified"` (the AI agent must process it; this can take a few minutes on testnet).
5. Once verified, confirm the resource appears in the catalog at `GET /resources`.

---

## Step 3 — Execute the purchase

1. Open the frontend and navigate to the **Catalog** tab.
2. Connect the buyer wallet (the one funded in Step 1). Freighter shows a connection prompt; confirm it.
3. Click the resource card for the fixture resource to open the **Resource Preview** modal, then click **Buy**.
4. The `BuyModal` shows the resource title, price in USDC, and the recipient's short address. Confirm these match the fixture resource.
5. Click **Pay X.XX USDC**. Freighter opens a transaction signing prompt showing:
   - Operation type: `Payment`
   - Asset: `USDC` (the testnet USDC contract)
   - Amount: the resource price
   - Destination: the agent's public address (`PAY_TO` in the backend environment)
6. Approve the transaction in Freighter.
7. The modal progresses through `paying` → `success`. On success it shows:
   - A settlement reference (transaction hash, `tx...`)
   - An explorer link (Stellar Expert or Stellar Laboratory for testnet)
   - A **View receipt** link pointing to `GET /payments/receipts/:receiptId`
   - The resource URL or download link

If the modal shows an error at step 6–7, see the **Troubleshooting** section below.

---

## Step 4 — Verify on-chain settlement

Open the explorer link shown in the success modal. On the Stellar Expert testnet view, confirm:

- The transaction is in a `success` ledger state.
- The source account matches the buyer wallet address.
- The payment destination matches the agent address (`PAY_TO`).
- The asset is USDC on testnet.
- The amount matches the resource price.

Alternatively, query Horizon directly:

```
https://horizon-testnet.stellar.org/accounts/YOUR_BUYER_G_ADDRESS/payments
```

The most recent payment entry should match the purchase.

---

## Step 5 — Verify the backend receipt

The receipt URL from the success modal points to `GET /payments/receipts/:receiptId` on the backend. Open it directly in a browser or with curl:

```sh
curl https://backend-1bhj.vercel.app/payments/receipts/RECEIPT_ID
```

A valid receipt response includes:

```json
{
  "id": "RECEIPT_ID",
  "resourceId": "...",
  "buyerAddress": "G...",
  "amount": "0.01",
  "txHash": "...",
  "settledAt": "..."
}
```

Confirm that:

- `buyerAddress` matches the buyer wallet used in Step 3.
- `txHash` matches the transaction hash from Step 4.
- `resourceId` matches the fixture resource's ID.

---

## Troubleshooting

| Symptom | Likely cause | Resolution |
|---|---|---|
| Freighter signing prompt does not appear | Wallet not connected, or Freighter popup blocked | Reconnect the wallet; allow the Freighter popup in browser settings |
| `WALLET_REJECTED` error in BuyModal | User dismissed the Freighter prompt | Click **Try again** and approve the transaction |
| `SETTLEMENT_FAILED` error after signing | The x402 payment was sent but the backend rejected delivery | Check the backend Vercel function logs; the agent address or USDC contract may be misconfigured |
| `Can't reach the SynapsVault API` | Backend is unreachable | Verify the backend deployment is live and `/resources` returns JSON |
| `PRICE_CONFLICT` / `QUOTE_CHANGED` dialog | Resource price changed between catalog load and payment | Confirm the new price in the dialog and retry |
| Receipt endpoint returns 404 | Backend did not persist the receipt | Inspect the backend function logs for a database write failure |
| Buyer wallet has no USDC | Testnet USDC not added | Follow Step 1's USDC funding instructions |

---

## Scope note

This procedure covers the buyer-side payment path only. Creator-side registration (issuing the Soroban `register` transaction after publication) is documented in `docs/BACKEND_SETUP.md` and `docs/issue-429-verification-registration-milestones.md`. Wallet sign-in for creator operations is covered in `docs/session-expiry.md`.
