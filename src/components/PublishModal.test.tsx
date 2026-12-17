import { render, screen, waitFor, act } from "@testing-library/react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import i18n, { loadLocale } from "../i18n/config.js";
import { PublishModal, nextStepMessageKey } from "./PublishModal.js";
import { publishLinkResource, publishFileResource, FILE_SIZE_LIMIT_BYTES } from "../api/resources.js";
import en from "../i18n/locales/en.json";
import es from "../i18n/locales/es.json";
import type { PublishResult } from "../api/resources.js";

vi.mock("../api/resources.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/resources.js")>();
  return {
    ...actual,
    publishLinkResource: vi.fn(),
    publishFileResource: vi.fn(),
  };
});

describe("PublishModal", () => {
  const onClose = vi.fn();
  const onPublished = vi.fn();
  const apiKey = "test-api-key";

  beforeEach(async () => {
    vi.clearAllMocks();
    await act(() => i18n.changeLanguage("en"));
  });

  // ─── Rendering ───────────────────────────────────────────────────────────────

  it("renders the publish form with required fields", () => {
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByRole("heading", { name: /publish a resource/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/title/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/price/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/external url/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /publish/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
  });

  it("shows the USDC decimal-limit hint below the price field", () => {
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByText(/up to 7 decimal places/i)).toBeInTheDocument();
  });

  it("switches to file upload mode and shows the file input", async () => {
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByLabelText(/external url/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /file upload/i }));

    expect(document.querySelector('input[type="file"]')).toBeInTheDocument();
    expect(screen.queryByLabelText(/external url/i)).not.toBeInTheDocument();
  });

  it("closes when cancel is clicked", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onClose).toHaveBeenCalled();
  });

  // ─── Happy paths ─────────────────────────────────────────────────────────────

  it("publishes a link resource on happy path", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-1",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledWith(
        {
          title: "My Dataset",
          description: undefined,
          price: "0.50",
          externalUrl: "https://example.com/data.csv",
        },
        apiKey,
        undefined,
        expect.any(String),
      );
    });

    expect(screen.getByText(/published!/i)).toBeInTheDocument();
    expect(onPublished).toHaveBeenCalled();
  });

  it("accepts a valid http URL and submits successfully", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-2",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "http://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledWith(
        expect.objectContaining({ externalUrl: "http://example.com/data.csv" }),
        apiKey,
        undefined,
        expect.any(String),
      );
    });
    expect(onPublished).toHaveBeenCalled();
  });

  it("accepts a price with exactly 7 decimal places and submits", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-7dp",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.0000001");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledWith(
        expect.objectContaining({ price: "0.0000001" }),
        apiKey,
        undefined,
        expect.any(String),
      );
    });
    expect(onPublished).toHaveBeenCalled();
  });

  // ─── Success screen ──────────────────────────────────────────────────────────

  it("shows the resource title on the success screen when the response includes one", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-title",
      title: "Weather API",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "Weather API");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "1.00");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/weather");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/published!/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/weather api/i)).toBeInTheDocument();
  });

  it("shows the pending verification next-step when verificationStatus is pending", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-pending",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.success_next_pending)).toBeInTheDocument();
    });
  });

  it("shows the register next-step when verificationStatus is verified and not yet on-chain", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-verified",
      title: "My Dataset",
      verificationStatus: "verified",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.success_next_verified)).toBeInTheDocument();
    });
  });

  it("shows the already-registered message when onchainStatus is registered", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-registered",
      title: "My Dataset",
      verificationStatus: "verified",
      onchainStatus: "registered",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.success_next_registered)).toBeInTheDocument();
    });
  });

  it("shows the rejected next-step when verificationStatus is rejected", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-rejected",
      title: "My Dataset",
      verificationStatus: "rejected",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.success_next_rejected)).toBeInTheDocument();
    });
  });

  // ─── nextStepMessageKey unit tests ───────────────────────────────────────────

  describe("nextStepMessageKey", () => {
    it("returns the pending key for a pending resource", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "pending", onchainStatus: "none" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_pending");
    });

    it("returns the verified key for a verified but unregistered resource", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "verified", onchainStatus: "none" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_verified");
    });

    it("returns the registered key when onchainStatus is registered", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "verified", onchainStatus: "registered" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_registered");
    });

    it("returns the rejected key for a rejected resource", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "rejected", onchainStatus: "none" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_rejected");
    });

    it("returns the fallback key for an unknown verificationStatus", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "unknown", onchainStatus: "none" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_fallback");
    });

    it("returns the fallback key when result is null", () => {
      expect(nextStepMessageKey(null)).toBe("publish.success_next_fallback");
    });

    it("rejected takes priority over registered onchain status", () => {
      const result: PublishResult = { id: "1", title: "T", verificationStatus: "rejected", onchainStatus: "registered" };
      expect(nextStepMessageKey(result)).toBe("publish.success_next_rejected");
    });
  });

  // ─── API-level error ──────────────────────────────────────────────────────────

  it("shows error state when publish fails", async () => {
    vi.mocked(publishLinkResource).mockRejectedValue(new Error("API rate limited"));
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/api rate limited/i)).toBeInTheDocument();
    });
    expect(onPublished).not.toHaveBeenCalled();
  });

  // ─── Per-field validation: title ─────────────────────────────────────────────

  it("shows a title error and sets aria-invalid when title is blank", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const titleInput = screen.getByLabelText(/title/i);
    expect(titleInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(en.publish.title_required)).toBeInTheDocument();
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("title error element is associated with the input via aria-describedby", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const titleInput = screen.getByLabelText(/title/i);
    const errorId = titleInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(en.publish.title_required);
  });

  it("moves focus to the title input when title is blank on submit", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/title/i));
    });
  });

  it("clears the title error when the user starts typing", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    // Trigger title error.
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));
    expect(screen.getByText(en.publish.title_required)).toBeInTheDocument();

    // Fix the field.
    await user.type(screen.getByLabelText(/title/i), "A");
    expect(screen.queryByText(en.publish.title_required)).not.toBeInTheDocument();
  });

  // ─── Per-field validation: price ─────────────────────────────────────────────

  it("shows a price error and sets aria-invalid when price is blank", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const priceInput = screen.getByLabelText(/price \(usdc\)/i);
    expect(priceInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(en.publish.price_invalid)).toBeInTheDocument();
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("price error element is associated with the input via aria-describedby", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const priceInput = screen.getByLabelText(/price \(usdc\)/i);
    const errorId = priceInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(en.publish.price_invalid);
  });

  it("moves focus to the price input when price is invalid and title is valid", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/price \(usdc\)/i));
    });
  });

  it("rejects a price with 8 decimal places and shows the localized error", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.00000001");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.price_invalid)).toBeInTheDocument();
    });
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("rejects a zero price", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.price_invalid)).toBeInTheDocument();
    });
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("clears the price error when the user edits the field", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));
    expect(screen.getByText(en.publish.price_invalid)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/price \(usdc\)/i), "1");
    expect(screen.queryByText(en.publish.price_invalid)).not.toBeInTheDocument();
  });

  // ─── Per-field validation: URL ────────────────────────────────────────────────

  it("shows a URL error and sets aria-invalid for a javascript: URL", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const urlInput = screen.getByLabelText(/external url/i);
    expect(urlInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(en.publish.invalid_url)).toBeInTheDocument();
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("URL error element is associated with the input via aria-describedby", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const urlInput = screen.getByLabelText(/external url/i);
    const errorId = urlInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(en.publish.invalid_url);
  });

  it("rejects a data: URL and does not publish", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "data:text/html,<script>alert(1)</script>");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.invalid_url)).toBeInTheDocument();
    });
    expect(publishLinkResource).not.toHaveBeenCalled();
  });

  it("moves focus to the URL input when URL is invalid and title/price are valid", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "not-a-url");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/external url/i));
    });
  });

  it("clears the URL error when the user edits the field", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));
    expect(screen.getByText(en.publish.invalid_url)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/external url/i), "h");
    expect(screen.queryByText(en.publish.invalid_url)).not.toBeInTheDocument();
  });

  // ─── Per-field validation: file ───────────────────────────────────────────────

  it("shows a file error and sets aria-invalid when no file is selected in file mode", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(fileInput).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText(en.publish.file_required)).toBeInTheDocument();
    expect(vi.mocked(publishFileResource)).not.toHaveBeenCalled();
  });

  it("file error element is associated with the input via aria-describedby", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const errorId = fileInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(en.publish.file_required);
  });

  it("moves focus to the file input when no file is selected", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await waitFor(() => {
      expect(document.activeElement).toBe(fileInput);
    });
  });

  // ─── Per-field validation: file size ─────────────────────────────────────────

  it("shows the file size hint below the file input in file upload mode", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));

    expect(screen.getByText(en.publish.file_size_hint)).toBeInTheDocument();
  });

  it("file input is described by the size hint when there is no file error", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const hintId = fileInput.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    const hintEl = document.getElementById(hintId!);
    expect(hintEl).toBeInTheDocument();
    expect(hintEl).toHaveTextContent(en.publish.file_size_hint);
  });

  it("rejects an oversized file, sets aria-invalid, and does not submit", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");

    const oversizedFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES + 1)],
      "big.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, oversizedFile);

    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.file_too_large)).toBeInTheDocument();
    });
    expect(fileInput).toHaveAttribute("aria-invalid", "true");
    expect(vi.mocked(publishFileResource)).not.toHaveBeenCalled();
  });

  it("oversized-file error is associated with the input via aria-describedby", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");

    const oversizedFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES + 1)],
      "big.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, oversizedFile);
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.file_too_large)).toBeInTheDocument();
    });

    const errorId = fileInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorEl = document.getElementById(errorId!);
    expect(errorEl).toBeInTheDocument();
    expect(errorEl).toHaveTextContent(en.publish.file_too_large);
  });

  it("preserves title, description, and price when file is oversized", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "Keep Me");
    await user.type(screen.getByLabelText(/description/i), "Still here");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "2.50");

    const oversizedFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES + 1)],
      "big.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, oversizedFile);
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.file_too_large)).toBeInTheDocument();
    });

    expect(screen.getByLabelText(/title/i)).toHaveValue("Keep Me");
    expect(screen.getByLabelText(/description/i)).toHaveValue("Still here");
    expect(screen.getByLabelText(/price \(usdc\)/i)).toHaveValue("2.50");
  });

  it("accepts a file at exactly the size limit", async () => {
    vi.mocked(publishFileResource).mockResolvedValue({
      id: "res-exact",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");

    const exactFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES)],
      "exact.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, exactFile);
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(vi.mocked(publishFileResource)).toHaveBeenCalled();
    });
    expect(screen.queryByText(en.publish.file_too_large)).not.toBeInTheDocument();
  });

  it("clears the oversized-file error when a new (valid) file is selected", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: /file upload/i }));
    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");

    const oversizedFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES + 1)],
      "big.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, oversizedFile);
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(en.publish.file_too_large)).toBeInTheDocument();
    });

    const smallFile = new File(["hello"], "small.txt", { type: "text/plain" });
    await userEvent.upload(fileInput, smallFile);

    expect(screen.queryByText(en.publish.file_too_large)).not.toBeInTheDocument();
  });

  // ─── Title takes focus priority over price ────────────────────────────────────

  it("focuses title first when both title and price are invalid", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    // Leave title blank, leave price blank, fill URL.
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText(/title/i));
    });
    // Both errors should be shown.
    expect(screen.getByText(en.publish.title_required)).toBeInTheDocument();
    expect(screen.getByText(en.publish.price_invalid)).toBeInTheDocument();
  });

  // ─── Keyboard navigation ──────────────────────────────────────────────────────

  it("can submit the form using the keyboard via Tab and Enter", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({
      id: "res-kb",
      title: "My Dataset",
      verificationStatus: "pending",
      onchainStatus: "none",
    });
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    // Focus the title input directly and fill all fields by keyboard.
    const titleInput = screen.getByLabelText(/title/i);
    titleInput.focus();
    await user.keyboard("My Dataset");
    await user.tab();
    // description field
    await user.tab();
    // price field
    await user.keyboard("1.50");
    await user.tab();
    // external url field
    await user.keyboard("https://example.com/data.csv");
    // Tab to cancel button, then to submit button, then Enter.
    await user.tab();
    await user.tab();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledWith(
        expect.objectContaining({ title: "My Dataset", price: "1.50" }),
        apiKey,
        undefined,
        expect.any(String),
      );
    });
  });

  // ─── Localization ─────────────────────────────────────────────────────────────

  it("shows the title error in Spanish when the UI language is es", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
  it("ignores a second submission dispatched in the same tick", async () => {
    let resolvePublish: (value: { id: string }) => void = () => {};
    vi.mocked(publishLinkResource).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePublish = resolve;
        }),
    );

    const { container } = render(
      <PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />,
    );

    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "My Dataset" } });
    fireEvent.change(screen.getByLabelText(/price/i), { target: { value: "0.50" } });
    fireEvent.change(screen.getByLabelText(/external url/i), {
      target: { value: "https://example.com/data.csv" },
    });

    const form = container.querySelector("form");
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledTimes(1);
    });

    resolvePublish({ id: "res-4" });

    await waitFor(() => {
      expect(screen.getByText(/published!/i)).toBeInTheDocument();
    });
    expect(onPublished).toHaveBeenCalledTimes(1);
  });

  it("allows republishing from the error state after a failed submission", async () => {
    vi.mocked(publishLinkResource)
      .mockRejectedValueOnce(new Error("API rate limited"))
      .mockResolvedValueOnce({ id: "res-5" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/api rate limited/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /try again/i }));
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/published!/i)).toBeInTheDocument();
    });
    expect(publishLinkResource).toHaveBeenCalledTimes(2);
    expect(onPublished).toHaveBeenCalledTimes(1);
  });

  it("reuses the original submission's idempotency key when retrying after a lost response", async () => {
    vi.mocked(publishLinkResource)
      .mockRejectedValueOnce(new Error("Network request failed"))
      .mockResolvedValueOnce({ id: "res-6" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/network request failed/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /try again/i }));
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/published!/i)).toBeInTheDocument();
    });

    expect(publishLinkResource).toHaveBeenCalledTimes(2);
    const [firstPayload, , , firstKey] = vi.mocked(publishLinkResource).mock.calls[0];
    const [retryPayload, , , retryKey] = vi.mocked(publishLinkResource).mock.calls[1];
    expect(retryPayload).toEqual(firstPayload);
    expect(typeof retryKey).toBe("string");
    expect(retryKey).toBe(firstKey);
    expect(onPublished).toHaveBeenCalledTimes(1);
  });

  it("mints a new idempotency key when the form changes between attempts", async () => {
    vi.mocked(publishLinkResource)
      .mockRejectedValueOnce(new Error("Network request failed"))
      .mockResolvedValueOnce({ id: "res-7" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/network request failed/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /try again/i }));
    await user.type(screen.getByLabelText(/title/i), " (v2)");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/published!/i)).toBeInTheDocument();
    });

    expect(publishLinkResource).toHaveBeenCalledTimes(2);
    const firstKey = vi.mocked(publishLinkResource).mock.calls[0][3];
    const editedKey = vi.mocked(publishLinkResource).mock.calls[1][3];
    expect(typeof editedKey).toBe("string");
    expect(editedKey).not.toBe(firstKey);
  });

  it("closes when cancel is clicked", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(es.publish.price_field, { exact: false }), "0.50");
    await user.type(screen.getByLabelText(es.publish.external_url_field, { exact: false }), "https://example.com/d.csv");
    await user.click(screen.getByRole("button", { name: es.publish.submit }));

    await waitFor(() => {
      expect(screen.getByText(es.publish.title_required)).toBeInTheDocument();
    });
  });

  it("shows the price error in Spanish when the UI language is es", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(es.publish.title_field, { exact: false }), "Mi conjunto");
    await user.type(screen.getByLabelText(es.publish.external_url_field, { exact: false }), "https://example.com/d.csv");
    await user.click(screen.getByRole("button", { name: es.publish.submit }));

    await waitFor(() => {
      expect(screen.getByText(es.publish.price_invalid)).toBeInTheDocument();
    });
  });

  it("shows the URL error in Spanish when the UI language is es", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(es.publish.title_field, { exact: false }), "Mi conjunto");
    await user.type(screen.getByLabelText(es.publish.price_field, { exact: false }), "0.50");
    await user.type(screen.getByLabelText(es.publish.external_url_field, { exact: false }), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: es.publish.submit }));

    await waitFor(() => {
      expect(screen.getByText(es.publish.invalid_url)).toBeInTheDocument();
    });
  });

  it("shows the file error in Spanish when the UI language is es", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: es.publish.file_upload }));
    await user.type(screen.getByLabelText(es.publish.title_field, { exact: false }), "Mi conjunto");
    await user.type(screen.getByLabelText(es.publish.price_field, { exact: false }), "0.50");
    await user.click(screen.getByRole("button", { name: es.publish.submit }));

    await waitFor(() => {
      expect(screen.getByText(es.publish.file_required)).toBeInTheDocument();
    });
  });

  it("shows the price hint in Spanish", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByText(es.publish.price_hint)).toBeInTheDocument();
  });

  it("shows the file size hint in Spanish when in file upload mode", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: es.publish.file_upload }));

    expect(screen.getByText(es.publish.file_size_hint)).toBeInTheDocument();
  });

  it("shows the oversized-file error in Spanish", async () => {
    await loadLocale("es");
    await act(() => i18n.changeLanguage("es"));
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.click(screen.getByRole("button", { name: es.publish.file_upload }));
    await user.type(screen.getByLabelText(es.publish.title_field, { exact: false }), "Mi conjunto");
    await user.type(screen.getByLabelText(es.publish.price_field, { exact: false }), "0.50");

    const oversizedFile = new File(
      [new Uint8Array(FILE_SIZE_LIMIT_BYTES + 1)],
      "grande.bin",
      { type: "application/octet-stream" },
    );
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    await userEvent.upload(fileInput, oversizedFile);
    await user.click(screen.getByRole("button", { name: es.publish.submit }));

    await waitFor(() => {
      expect(screen.getByText(es.publish.file_too_large)).toBeInTheDocument();
    });
  });

  // ─── aria-invalid removed on valid submission ─────────────────────────────────

  it("does not set aria-invalid on fields that pass validation", () => {
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByLabelText(/title/i)).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/price \(usdc\)/i)).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText(/external url/i)).not.toHaveAttribute("aria-invalid", "true");
  });

  // ─── hint remains when price has no error ─────────────────────────────────────

  it("price field is described by the hint when there is no price error", () => {
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    const priceInput = screen.getByLabelText(/price \(usdc\)/i);
    const hintId = priceInput.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    const hintEl = document.getElementById(hintId!);
    expect(hintEl).toBeInTheDocument();
    expect(hintEl).toHaveTextContent(/up to 7 decimal places/i);
  });

  // ─── within helpers for error proximity ───────────────────────────────────────

  it("title error is rendered inside the title field group", async () => {
    const user = userEvent.setup();
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/price \(usdc\)/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    const titleInput = screen.getByLabelText(/title/i);
    const errorId = titleInput.getAttribute("aria-describedby")!;
    // Error element is in the DOM and not inside the price or URL containers.
    const priceErrorEl = document.getElementById("publish-price-input-error");
    const urlErrorEl = document.getElementById("publish-url-input-error");
    expect(priceErrorEl).not.toBeInTheDocument();
    expect(urlErrorEl).not.toBeInTheDocument();
    expect(document.getElementById(errorId)).toHaveTextContent(en.publish.title_required);
  });
});
