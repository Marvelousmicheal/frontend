import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Keypair } from "@stellar/stellar-sdk";
import { PurchasesDashboard } from "./PurchasesDashboard.js";
import { fetchBuyerPayments } from "../api/payments.js";

vi.mock("../api/payments.js", () => ({
  fetchBuyerPayments: vi.fn(),
  receiptUrl: (id: string) => `https://api.example.com/payments/${id}/receipt`,
}));

// Real StrKey account IDs (valid checksums), derived from fixed test seeds.
const ADDRESS = "GCXQNI7DFELRJZHTK3AZZGYVZUMVD3DOMZRKU556A5KH6KETQM2B25LE";
const OTHER_ADDRESS = "GAW7AQJF6AAVV62HZ2CTV34HOIEU76KJRQKMWG46CKLTYKJH3IH2NNZN";
const CREATOR_ADDRESS = "GCT7NX5PR44LRG5IZZSJWWKPSHSNAH64K744SSJ56Q5V4UFJTBZWOOJ6";
// A secret seed, derived at runtime so no seed literal lives in the repo.
const SECRET_SEED = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7)).secret();
// Right length and alphabet, but the last character is changed, so the checksum fails.
const BAD_CHECKSUM = `${ADDRESS.slice(0, -1)}${ADDRESS.endsWith("A") ? "B" : "A"}`;

describe("PurchasesDashboard", () => {
  beforeEach(() => {
    vi.mocked(fetchBuyerPayments).mockReset();
  });

  it("rejects an invalid address without calling the API", async () => {
    render(<PurchasesDashboard />);

    const input = screen.getByLabelText("Wallet address");
    await userEvent.type(input, "not-an-address");
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/valid Stellar address/);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(fetchBuyerPayments).not.toHaveBeenCalled();
  });

  it.each([
    ["a mistyped character (bad checksum)", BAD_CHECKSUM],
    ["a secret seed instead of an account ID", SECRET_SEED],
    ["a muxed account", "MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAACJUQ"],
    ["an address that is one character short", ADDRESS.slice(0, -1)],
    ["a space inside the address", `${ADDRESS.slice(0, 20)} ${ADDRESS.slice(20)}`],
  ])("rejects %s locally without calling the API", async (_case, value) => {
    render(<PurchasesDashboard />);

    const input = screen.getByLabelText("Wallet address");
    await userEvent.type(input, value);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/valid Stellar address/);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveValue(value);
    expect(fetchBuyerPayments).not.toHaveBeenCalled();
  });

  it("accepts a valid address pasted with surrounding whitespace and invisible characters", async () => {
    vi.mocked(fetchBuyerPayments).mockResolvedValue([]);
    render(<PurchasesDashboard />);

    const input = screen.getByLabelText("Wallet address");
    await userEvent.click(input);
    await userEvent.paste(`\u200B\n\t ${ADDRESS} \u00A0\r\n\uFEFF`);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(fetchBuyerPayments).toHaveBeenCalledTimes(1);
    expect(fetchBuyerPayments).toHaveBeenCalledWith(ADDRESS);
    // The field shows the address that was looked up, not the pasted padding.
    expect(input).toHaveValue(ADDRESS);
    expect(await screen.findByText(/No purchases/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not look up an invalid initial wallet", async () => {
    render(<PurchasesDashboard initialWallet={BAD_CHECKSUM} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/valid Stellar address/);
    expect(fetchBuyerPayments).not.toHaveBeenCalled();
  });

  it("clears the invalid state once the input is edited", async () => {
    render(<PurchasesDashboard />);

    const input = screen.getByLabelText("Wallet address");
    await userEvent.type(input, BAD_CHECKSUM);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    await userEvent.type(input, "{Backspace}");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("looks up the connected wallet from the shortcut", async () => {
    vi.mocked(fetchBuyerPayments).mockResolvedValue([]);
    render(<PurchasesDashboard connectedWallet={ADDRESS} />);

    await userEvent.click(screen.getByRole("button", { name: /Use connected wallet/ }));

    expect(fetchBuyerPayments).toHaveBeenCalledWith(ADDRESS);
    expect(await screen.findByText(/No purchases/i)).toBeInTheDocument();
  });

  it("does not look up a malformed connected wallet from the shortcut", async () => {
    render(<PurchasesDashboard connectedWallet={BAD_CHECKSUM} />);

    await userEvent.click(screen.getByRole("button", { name: /Use connected wallet/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/valid Stellar address/);
    expect(fetchBuyerPayments).not.toHaveBeenCalled();
  });

  it("uppercases a valid lowercase address and lists purchases with titles and a total", async () => {
    vi.mocked(fetchBuyerPayments).mockResolvedValue([
      {
        id: "pay-1",
        resourceId: "res-1",
        amount: "1.5",
        payerAddress: ADDRESS,
        recipientAddress: CREATOR_ADDRESS,
        paidAt: "2026-06-24T12:00:00.000Z",
      },
    ]);

    render(<PurchasesDashboard resourceTitles={{ "res-1": "Premium Dataset" }} />);

    await userEvent.type(screen.getByLabelText("Wallet address"), `  ${ADDRESS.toLowerCase()} `);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(fetchBuyerPayments).toHaveBeenCalledWith(ADDRESS);
    expect(await screen.findByText("Premium Dataset")).toBeInTheDocument();
    expect(screen.getByText("1 purchase · 1.50 USDC total")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View receipt/ })).toHaveAttribute(
      "href",
      "https://api.example.com/payments/pay-1/receipt",
    );
  });

  it("hides the previous wallet's results when a later lookup fails", async () => {
    vi.mocked(fetchBuyerPayments).mockResolvedValueOnce([
      {
        id: "pay-1",
        resourceId: "res-1",
        amount: "1.5",
        payerAddress: ADDRESS,
        recipientAddress: CREATOR_ADDRESS,
        paidAt: "2026-06-24T12:00:00.000Z",
      },
    ]);

    render(<PurchasesDashboard resourceTitles={{ "res-1": "Premium Dataset" }} />);

    const input = screen.getByLabelText("Wallet address");
    await userEvent.type(input, ADDRESS);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByText("Premium Dataset")).toBeInTheDocument();
    expect(screen.getByText("1 purchase · 1.50 USDC total")).toBeInTheDocument();

    vi.mocked(fetchBuyerPayments).mockRejectedValueOnce(new Error("Network error"));

    await userEvent.clear(input);
    await userEvent.type(input, OTHER_ADDRESS);
    await userEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Network error/);
    expect(fetchBuyerPayments).toHaveBeenLastCalledWith(OTHER_ADDRESS);
    expect(screen.queryByText("Premium Dataset")).not.toBeInTheDocument();
    expect(screen.queryByText("1 purchase · 1.50 USDC total")).not.toBeInTheDocument();
    expect(screen.queryByText(/No purchases/i)).not.toBeInTheDocument();
  });
});
