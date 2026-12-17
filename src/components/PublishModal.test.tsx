import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PublishModal } from "./PublishModal.js";
import { publishLinkResource } from "../api/resources.js";

vi.mock("../api/resources.js", () => ({
  publishLinkResource: vi.fn(),
  publishFileResource: vi.fn(),
}));

describe("PublishModal", () => {
  const onClose = vi.fn();
  const onPublished = vi.fn();
  const apiKey = "test-api-key";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the publish form with required fields", () => {
    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByRole("heading", { name: /publish a resource/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/title/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/price/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/external url/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /publish/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /close/i })).toBeInTheDocument();
  });

  it("publishes a link resource on happy path", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({ id: "res-1" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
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

  it("shows error state when publish fails", async () => {
    vi.mocked(publishLinkResource).mockRejectedValue(new Error("API rate limited"));
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "https://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/api rate limited/i)).toBeInTheDocument();
    });
    expect(onPublished).not.toHaveBeenCalled();
  });

  it("rejects a javascript: URL with an inline error and does not publish", async () => {
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "javascript:alert(1)");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid URL starting with http/i)).toBeInTheDocument();
    });
    expect(publishLinkResource).not.toHaveBeenCalled();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it("rejects a data: URL with an inline error and does not publish", async () => {
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "data:text/html,<script>alert(1)</script>");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(screen.getByText(/valid URL starting with http/i)).toBeInTheDocument();
    });
    expect(publishLinkResource).not.toHaveBeenCalled();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it("accepts a valid http URL and submits successfully", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({ id: "res-2" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
    await user.type(screen.getByLabelText(/external url/i), "http://example.com/data.csv");
    await user.click(screen.getByRole("button", { name: /^publish$/i }));

    await waitFor(() => {
      expect(publishLinkResource).toHaveBeenCalledWith(
        {
          title: "My Dataset",
          description: undefined,
          price: "0.50",
          externalUrl: "http://example.com/data.csv",
        },
        apiKey,
        undefined,
        expect.any(String),
      );
    });
    expect(onPublished).toHaveBeenCalled();
  });

  it("accepts a valid https URL and submits successfully", async () => {
    vi.mocked(publishLinkResource).mockResolvedValue({ id: "res-3" });
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    await user.type(screen.getByLabelText(/title/i), "My Dataset");
    await user.type(screen.getByLabelText(/price/i), "0.50");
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
    expect(onPublished).toHaveBeenCalled();
  });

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

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onClose).toHaveBeenCalled();
  });

  it("switches to file upload mode and shows the file input", async () => {
    const user = userEvent.setup();

    render(<PublishModal apiKey={apiKey} onClose={onClose} onPublished={onPublished} />);

    expect(screen.getByLabelText(/external url/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /file upload/i }));

    expect(document.querySelector('input[type="file"]')).toBeInTheDocument();
    expect(screen.queryByLabelText(/external url/i)).not.toBeInTheDocument();
  });
});
