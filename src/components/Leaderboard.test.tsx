import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LeaderboardEntry } from "../api/resources.js";
import { fetchLeaderboard } from "../api/resources.js";
import { Leaderboard } from "./Leaderboard.js";

vi.mock("../api/resources.js", () => ({
  fetchLeaderboard: vi.fn(),
}));

const entry = (id: string, name: string, totalEarned: string): LeaderboardEntry => ({
  id,
  name,
  walletAddress: `G${id.padEnd(55, "A")}`,
  joinedAt: "2026-01-01T00:00:00.000Z",
  totalResources: 4,
  listedResources: 3,
  verifiedResources: 2,
  totalSales: 6,
  totalEarned,
});

describe("Leaderboard", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [entry("lower", "Lower Earner", "922337203685.4775806"), entry("higher", "Higher Earner", "922337203685.4775807")],
    [entry("higher", "Higher Earner", "922337203685.4775807"), entry("lower", "Lower Earner", "922337203685.4775806")],
  ])("orders adjacent high-value earnings exactly", async (...entries) => {
    vi.mocked(fetchLeaderboard).mockResolvedValue(entries);
    render(<Leaderboard />);

    const table = await screen.findByRole("table");
    await waitFor(() => {
      const rows = within(table).getAllByRole("row").slice(1);
      expect(within(rows[0]).getByText("Higher Earner")).toBeInTheDocument();
      expect(within(rows[1]).getByText("Lower Earner")).toBeInTheDocument();
    });
  });

  it("shows metric labels with leaderboard details in the narrow layout", async () => {
    vi.mocked(fetchLeaderboard).mockResolvedValue([entry("creator", "Creator One", "12.5")]);
    render(<Leaderboard />);

    const compactList = await screen.findByRole("list");
    expect(within(compactList).getByText("Rank")).toBeInTheDocument();
    expect(within(compactList).getByText("Resources")).toBeInTheDocument();
    expect(within(compactList).getByText("Sales")).toBeInTheDocument();
    expect(within(compactList).getByText("Earned (USDC)")).toBeInTheDocument();

    const creatorCard = within(compactList).getByText("Creator One").closest("li");
    expect(creatorCard).toHaveTextContent("Gcre…AAAA");
    expect(creatorCard).toHaveTextContent("4");
    expect(creatorCard).toHaveTextContent("6");
    expect(creatorCard).toHaveTextContent("12.50");
  });
});
