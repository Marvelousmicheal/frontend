import React, { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAnalytics } from "../hooks/useAnalytics.js";
import { retryAfterMsFrom } from "../api/http.js";
import type { RecentPayment, ResourceStat } from "../api/analytics.js";
import { ErrorBanner } from "./ErrorBanner.js";
import { StatusTag, formatPrice, shortAddress } from "./ResourceCard.js";
import { StatCard, formatCount, timeAgo } from "./StatCard.js";
import { safeExternalUrl } from "../lib/safeUrl.js";

interface Props {
  apiKey: string;
}

// USDC has 6 decimals on-chain; we normalize to 7 decimal places (scaled integer
// units) so sorting, totals, and shares all operate on the same representation
// and agree at supported precision without floating-point drift.
const USDC_DECIMALS = 7;
const USDC_SCALE = 10n ** BigInt(USDC_DECIMALS);

const normalizeUsdc = (value: string | number | null | undefined): bigint => {
  if (value === null || value === undefined) return 0n;
  const raw = typeof value === "number" ? value.toFixed(USDC_DECIMALS) : String(value).trim();
  if (!raw) return 0n;
  const match = /^(-)?(\d*)(?:\.(\d*))?$/.exec(raw);
  if (!match) return 0n;
  const [, sign, whole = "", frac = ""] = match;
  const paddedFrac = (frac + "0".repeat(USDC_DECIMALS)).slice(0, USDC_DECIMALS);
  const units = BigInt(whole || "0") * USDC_SCALE + BigInt(paddedFrac || "0");
  return sign ? -units : units;
};

const usdcToNumber = (units: bigint): number => Number(units) / Number(USDC_SCALE);

const earnedUnitsOf = (r: ResourceStat) => normalizeUsdc(r.totalEarned);
=======

export function AnalyticsDashboard({ apiKey }: Props) {
  const { t, i18n } = useTranslation();
  const { data, loading, error, errorObject, lastRefreshedAt, retry } = useAnalytics(apiKey);

  const sorted = useMemo(() => {
    const resources = data?.resources ?? [];
    return [...resources].sort((a, b) => {
      const diff = earnedUnitsOf(b) - earnedUnitsOf(a);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });
  }, [data]);
  const lastRefreshed = lastRefreshedAt
    ? (
        <p className="text-xs text-fg-muted">
          {t("analytics.last_refreshed", {
            time: new Date(lastRefreshedAt).toLocaleString(i18n.language || undefined),
          })}
        </p>
      )
    : null;

  if (loading && !data) return <AnalyticsSkeleton />;

  if (error) {
    return (
      <>
        <ErrorBanner message={error} retryAfterMs={retryAfterMsFrom(errorObject)} onRetry={retry} />
        {lastRefreshed}
      </>
    );
  }

  if (!data) return null;

  const { summary } = data;

  // Empty state
  if (summary.totalResources === 0)
    return (
      <div className="synapse-empty" aria-live="polite">
        <div className="synapse-empty__icon" aria-hidden="true">
          <svg width="24" height="24" fill="none" viewBox="0 0 18 18" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 15.5 6.5 9l3 3.5 3-6 3 5" />
          </svg>
        </div>
        <p className="synapse-empty__title">{t("analytics.empty_title")}</p>
        <p className="synapse-empty__body">
          {t("analytics.empty_body")}
        </p>
      </div>
    );

  const totalEarnedUnits = normalizeUsdc(summary.totalEarned);
  const totalEarned = usdcToNumber(totalEarnedUnits);
  const avgSale = summary.totalSales > 0 ? totalEarned / summary.totalSales : 0;
  const { verified, pending, rejected } = summary.verification;

  return (
    <div className="space-y-6" aria-live="polite" aria-busy={loading}>
      {lastRefreshed}

      {/* Aggregate revenue metrics */}
      <section aria-labelledby="analytics-aggregate-heading" className="space-y-3">
        <div className="space-y-1">
          <h2 id="analytics-aggregate-heading" className="text-base font-semibold text-fg">
            {t("analytics.aggregate_heading")}
          </h2>
          <p className="text-xs text-fg-muted">{t("analytics.aggregate_period_note")}</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatCard
          label={t("analytics.total_earned")}
          value={formatPrice(summary.totalEarned)}
          unit={summary.currency}
          tone="accent"
          note={t("analytics.paid_note")}
        />
        <StatCard
          label={t("analytics.total_sales")}
          value={formatCount(summary.totalSales)}
          note={
            summary.totalSales > 0
              ? t("analytics.avg_sale", { amount: formatPrice(avgSale.toFixed(2)), currency: summary.currency })
              : t(summary.totalResources !== 1 ? "analytics.across_resources_plural" : "analytics.across_resources", { count: summary.totalResources })
          }
        />
        <StatCard
          label={t("analytics.listed_resources")}
          value={`${formatCount(summary.listedResources)} / ${formatCount(summary.totalResources)}`}
          progress={summary.listedResources / summary.totalResources}
          tone="success"
          note={t("analytics.verification_summary", { verified, pending, rejected })}
        />
        </div>
      </section>

      {/* Per-resource breakdown */}
      <section aria-labelledby="analytics-breakdown-heading" className="rounded-xl border border-line bg-surface shadow-sm">
        <div className="space-y-1 border-b border-line px-4 py-3 sm:px-5">
          <h2 id="analytics-breakdown-heading" className="text-base font-semibold text-fg">
            {t("analytics.earnings_by_resource")}
          </h2>
          <p className="text-xs text-fg-muted">{t("analytics.breakdown_period_note")}</p>
        </div>
        <ul role="list" className="divide-y divide-line">
          {sorted.map((r) => {
            const units = earnedUnitsOf(r);
            const share = totalEarnedUnits > 0n ? Number((units * 10000n) / totalEarnedUnits) / 10000 : 0;
            return <ResourceRow key={r.id} resource={r} share={share} />;
          })}
        </ul>
      </section>
    </div>
  );
}

function AnalyticsSkeleton() {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">Loading analytics…</span>
      <div className="animate-pulse space-y-6" aria-hidden="true">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl bg-surface-hover" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-surface-hover" />
      </div>
    </div>
  );
}

function ResourceRow({ resource: r, share }: { resource: ResourceStat; share: number }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const pct = Math.round(share * 100);
  const accessUrl = safeExternalUrl(r.accessUrl);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-hover sm:gap-4 sm:px-5"
      >
        <svg
          className={`shrink-0 text-fg-subtle transition-transform ${open ? "rotate-90" : ""}`}
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M6 3.5 10.5 8 6 12.5" />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-fg">{r.title}</p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {formatPrice(r.price)} USDC · {r.listed ? t("analytics.listed") : t("analytics.unlisted")} · {r.totalSales} {t(r.totalSales !== 1 ? "analytics.sales" : "analytics.sale")}
          </p>
        </div>
        <div className="hidden w-28 items-center gap-2 sm:flex" title={t("analytics.percent_of_earnings", { percent: pct })}>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-sunken" aria-hidden="true">
            <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
          </div>
          <span className="w-8 text-right text-xs tabular-nums text-fg-subtle">{pct}%</span>
        </div>
        <p className="w-24 text-right font-mono text-sm font-semibold tabular-nums text-accent-text">
          {formatPrice(r.totalEarned)}
          <span className="ml-1 font-sans text-xs font-medium text-fg-subtle">USDC</span>
        </p>
      </button>

      <div id={panelId} hidden={!open} className="border-t border-line bg-surface-sunken/50 px-4 pb-4 pt-3 sm:px-5 sm:pl-12">
        <div className="mb-3">
          <StatusTag status={r.verificationStatus} type="verify" />
        </div>
        <p className="text-xs font-medium uppercase tracking-wide text-fg-muted">{t("analytics.resource_url")}</p>
        {accessUrl ? (
          <a
            href={accessUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-1 block truncate font-mono text-xs text-accent-text hover:underline"
          >
            {r.accessUrl}
          </a>
        ) : (
          <p className="mt-1 block truncate font-mono text-xs text-fg-subtle">{r.accessUrl}</p>
        )}

        <div className="mt-4 space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-fg-muted">{t("analytics.recent_payments")}</p>
          <p className="text-xs text-fg-subtle">{t("analytics.recent_payments_note")}</p>
        </div>
        {r.recentPayments.length > 0 ? (
          <ul className="mt-2 divide-y divide-line">
            {r.recentPayments.map((p, i) => (
              <PaymentRow key={i} payment={p} />
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-fg-subtle">{t("analytics.no_payments")}</p>
        )}
      </div>
    </li>
  );
}

function PaymentRow({ payment: p }: { payment: RecentPayment }) {
  const { t, i18n } = useTranslation();
  const paidDate = new Date(p.paidAt);
  const paidLabel = Number.isNaN(paidDate.getTime())
    ? p.paidAt
    : paidDate.toLocaleString(i18n.language || undefined);

  return (
    <li className="flex flex-col gap-1 py-2 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-fg-subtle">{t("analytics.payer")}</span>
        <span className="break-all font-mono text-fg-muted">{shortAddress(p.payerAddress)}</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-fg-subtle">{t("analytics.amount")}</span>
        <span className="font-mono font-medium tabular-nums text-fg">{formatPrice(p.amount)} USDC</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-fg-subtle">{t("analytics.paid_at")}</span>
        <time className="text-fg-muted" dateTime={p.paidAt}>
          {timeAgo(p.paidAt)}
          <span className="ml-1 text-fg-subtle">({paidLabel})</span>
        </time>
      </div>
    </li>
  );
}
