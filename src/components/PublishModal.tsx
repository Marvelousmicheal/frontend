import React, { useState, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { publishLinkResource, publishFileResource, type PublishResult, FILE_SIZE_LIMIT_BYTES } from "../api/resources.js";
import React, { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { publishLinkResource, publishFileResource } from "../api/resources.js";
import { newIdempotencyKey } from "../lib/idempotency.js";
import { useDialogA11y } from "../hooks/useDialogA11y.js";

interface Props {
  apiKey: string;
  onClose: () => void;
  onPublished: () => void;
}

type PublishType = "link" | "file";
type Step = "form" | "submitting" | "success" | "error";

interface FieldErrors {
  title?: string;
  price?: string;
  url?: string;
  file?: string;
}

export function isValidHttpUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:";
}

export function PublishModal({ apiKey, onClose, onPublished }: Props) {
  const { t } = useTranslation();
  const [publishType, setPublishType] = useState<PublishType>("link");
  const [step, setStep] = useState<Step>("form");
  const [apiError, setApiError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [publishResult, setPublishResult] = useState<PublishResult | null>(null);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [externalUrl, setExternalUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const submitInFlight = useRef(false);
  const submissionRef = useRef<{ fingerprint: string; idempotencyKey: string } | null>(null);

  /**
   * One idempotency key per logical submission. Retries after a lost response
   * reuse the original key so the backend returns the listing it already saved
   * instead of creating a second one; editing the form starts a new submission.
   */
  function idempotencyKeyForSubmission(): string {
    const fingerprint = [
      publishType,
      title,
      description,
      price,
      publishType === "link"
        ? externalUrl
        : file
          ? `${file.name}:${file.size}:${file.lastModified}`
          : "",
    ].join("\u0000");
    if (!submissionRef.current || submissionRef.current.fingerprint !== fingerprint) {
      submissionRef.current = { fingerprint, idempotencyKey: newIdempotencyKey() };
    }
    return submissionRef.current.idempotencyKey;
  }

  const titleRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // After a validation failure, move focus to the first field that has an error.
  const focusFirstErrorRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (focusFirstErrorRef.current) {
      focusFirstErrorRef.current.focus();
      focusFirstErrorRef.current = null;
    }
  });

  function validate(): { errors: FieldErrors; firstErrorRef: React.RefObject<HTMLInputElement | null> | null } {
    const errors: FieldErrors = {};
    let firstErrorRef: React.RefObject<HTMLInputElement | null> | null = null;

    if (!title.trim()) {
      errors.title = t("publish.title_required");
      if (!firstErrorRef) firstErrorRef = titleRef;
    }

    if (!/^\d+(\.\d{1,7})?$/.test(price) || Number(price) <= 0) {
      errors.price = t("publish.price_invalid");
      if (!firstErrorRef) firstErrorRef = priceRef;
    }

    if (publishType === "link" && !isValidHttpUrl(externalUrl)) {
      errors.url = t("publish.invalid_url");
      if (!firstErrorRef) firstErrorRef = urlRef;
    }

    if (publishType === "file" && !file) {
      errors.file = t("publish.file_required");
      if (!firstErrorRef) firstErrorRef = fileRef;
    }

    if (publishType === "file" && file && file.size > FILE_SIZE_LIMIT_BYTES) {
      errors.file = t("publish.file_too_large");
      if (!firstErrorRef) firstErrorRef = fileRef;
    }

    return { errors, firstErrorRef };
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setApiError("");
    if (submitInFlight.current || step === "submitting") return;
    setErrorMsg("");

    const { errors, firstErrorRef } = validate();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setStep("form");
      if (firstErrorRef?.current) {
        focusFirstErrorRef.current = firstErrorRef.current;
      }
      return;
    }

    setFieldErrors({});
    setStep("submitting");

    const idempotencyKey =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (publishType === "link" && !isValidHttpUrl(externalUrl)) {
      setErrorMsg(t("publish.invalid_url"));
      setStep("error");
      return;
    }
    const idempotencyKey = idempotencyKeyForSubmission();

    submitInFlight.current = true;
    setStep("submitting");

    try {
      let result: PublishResult;
      if (publishType === "link") {
        result = await publishLinkResource(
          { title, description: description || undefined, price, externalUrl },
          apiKey,
          undefined,
          idempotencyKey,
        );
      } else {
        // file is guaranteed non-null by validate()
        const formData = new FormData();
        formData.append("title", title);
        if (description) formData.append("description", description);
        formData.append("price", price);
        formData.append("file", file!);
        result = await publishFileResource(formData, apiKey, undefined, idempotencyKey);
      }
      setPublishResult(result);
      setStep("success");
      onPublished();
    } catch (err) {
      setApiError(
      submitInFlight.current = false;
      setErrorMsg(
        err instanceof Error
          ? err.message
          : t("publish.generic_error"),
      );
      setStep("error");
    }
  }

  if (step === "success") {
    const nextStepKey = nextStepMessageKey(publishResult);
    return (
      <Overlay onClose={onClose} labelledBy="publish-success-title">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-success-soft">
            <svg
              className="h-6 w-6 text-success"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h3 id="publish-success-title" className="text-lg font-semibold text-fg">
            {t("publish.success_title")}
          </h3>
          {publishResult ? (
            <>
              <p className="mt-2 text-sm font-medium text-fg">
                {t("publish.success_resource_title", { title: publishResult.title })}
              </p>
              <p className="mt-1 text-sm text-fg-muted">
                {t(nextStepKey)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-fg-muted">
              {t("publish.success_description")}
            </p>
          )}
          <button
            onClick={onClose}
            className="mt-6 rounded-lg bg-accent px-6 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            {t("publish.done")}
          </button>
        </div>
      </Overlay>
    );
  }

  return (
    <Overlay onClose={onClose} labelledBy="publish-title" canClose={() => step !== "submitting"}>
      <h2 id="publish-title" className="mb-4 text-lg font-semibold text-fg">
        {t("publish.title")}
      </h2>

      {/* Type toggle */}
      <div className="mb-4 flex gap-2">
        <TypeButton active={publishType === "link"} onClick={() => setPublishType("link")}>
          {t("publish.link")}
        </TypeButton>
        <TypeButton active={publishType === "file"} onClick={() => setPublishType("file")}>
          {t("publish.file_upload")}
        </TypeButton>
      </div>

      <form noValidate onSubmit={handleSubmit} className="space-y-4">
        <Field
          inputId="publish-title-input"
          label={t("publish.title_field")}
          required
          error={fieldErrors.title}
        >
          <input
            id="publish-title-input"
            ref={titleRef}
            type="text"
            value={title}
            onChange={(e) => { setTitle(e.target.value); setFieldErrors((prev) => ({ ...prev, title: undefined })); }}
            required
            aria-invalid={fieldErrors.title ? true : undefined}
            aria-describedby={fieldErrors.title ? "publish-title-input-error" : undefined}
            className="synapse-input"
            placeholder={t("publish.title_placeholder")}
          />
        </Field>

        <Field inputId="publish-description-input" label={t("publish.description_field")}>
          <textarea
            id="publish-description-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            className="synapse-input"
            placeholder={t("publish.description_placeholder")}
          />
        </Field>

        <Field
          inputId="publish-price-input"
          label={t("publish.price_field")}
          required
          error={fieldErrors.price}
        >
          <input
            id="publish-price-input"
            ref={priceRef}
            type="text"
            value={price}
            onChange={(e) => { setPrice(e.target.value); setFieldErrors((prev) => ({ ...prev, price: undefined })); }}
            required
            inputMode="decimal"
            pattern="^\d+(\.\d{1,7})?$"
            aria-invalid={fieldErrors.price ? true : undefined}
            aria-describedby={
              fieldErrors.price
                ? "publish-price-input-error"
                : "publish-price-input-hint"
            }
            className="synapse-input"
            placeholder={t("publish.price_placeholder")}
          />
          <p id="publish-price-input-hint" className="mt-1 text-xs text-fg-muted">
            {t("publish.price_hint")}
          </p>
        </Field>

        {publishType === "link" ? (
          <Field
            inputId="publish-url-input"
            label={t("publish.external_url_field")}
            required
            error={fieldErrors.url}
          >
            <input
              id="publish-url-input"
              ref={urlRef}
              type="url"
              value={externalUrl}
              onChange={(e) => { setExternalUrl(e.target.value); setFieldErrors((prev) => ({ ...prev, url: undefined })); }}
              required
              aria-invalid={fieldErrors.url ? true : undefined}
              aria-describedby={fieldErrors.url ? "publish-url-input-error" : undefined}
              className="synapse-input"
              placeholder={t("publish.external_url_placeholder")}
            />
          </Field>
        ) : (
          <Field
            inputId="publish-file-input"
            label={t("publish.file_field")}
            required
            error={fieldErrors.file}
          >
            <input
              id="publish-file-input"
              ref={fileRef}
              type="file"
              onChange={(e) => { setFile(e.target.files?.[0] ?? null); setFieldErrors((prev) => ({ ...prev, file: undefined })); }}
              required
              aria-invalid={fieldErrors.file ? true : undefined}
              aria-describedby={
                fieldErrors.file
                  ? "publish-file-input-error"
                  : "publish-file-input-hint"
              }
              className="w-full text-sm text-fg-muted file:mr-4 file:rounded-lg file:border-0 file:bg-accent-soft file:px-4 file:py-2 file:text-sm file:font-medium file:text-accent-text hover:file:bg-accent/15"
            />
            <p id="publish-file-input-hint" className="mt-1 text-xs text-fg-muted">
              {t("publish.file_size_hint")}
            </p>
          </Field>
        )}

        {step === "error" && (
          <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
          >
            {apiError}{" "}
            <button
              type="button"
              onClick={() => setStep("form")}
              className="font-medium underline hover:no-underline"
            >
              {t("publish.try_again")}
            </button>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg border border-line-strong px-4 py-3 text-sm font-medium text-fg hover:bg-surface-hover sm:w-auto sm:py-2"
          >
            {t("publish.cancel")}
          </button>
          <button
            type="submit"
            disabled={step === "submitting"}
            className="w-full rounded-lg bg-accent px-4 py-3 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50 sm:w-auto sm:py-2"
          >
            {step === "submitting" ? t("publish.submitting") : t("publish.submit")}
          </button>
        </div>
      </form>
    </Overlay>
  );
}

function Overlay({
  children,
  onClose,
  labelledBy,
  canClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
  labelledBy: string;
  canClose?: () => boolean;
}) {
  const { t } = useTranslation();
  const dialogRef = useDialogA11y<HTMLDivElement>({ onClose, canClose });

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="relative w-full max-w-none overflow-y-auto rounded-none bg-surface-raised p-4 shadow-xl outline-none sm:max-w-lg sm:rounded-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => { if (!canClose || canClose()) onClose(); }}
          className="absolute right-4 top-4 text-fg-subtle hover:text-fg"
          aria-label={t("publish.close")}
        >
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
        {children}
      </div>
    </div>
  );
}

function TypeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-4 py-1.5 text-sm font-medium transition-colors ${
        active
          ? "bg-accent text-white"
          : "bg-surface-hover text-fg hover:bg-line"
      }`}
    >
      {children}
    </button>
  );
}

function Field({
  inputId,
  label,
  required,
  error,
  children,
}: {
  inputId: string;
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={inputId} className="mb-1 block text-sm font-medium text-fg">
        {label}
        {required && <span className="text-danger"> *</span>}
      </label>
      {children}
      {error && (
        <p id={`${inputId}-error`} role="alert" className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Map the publish result's verification and on-chain status to the
 * appropriate next-step i18n key shown on the success screen.
 */
export function nextStepMessageKey(result: PublishResult | null): string {
  if (!result) return "publish.success_next_fallback";
  const { verificationStatus, onchainStatus } = result;
  if (verificationStatus === "rejected") return "publish.success_next_rejected";
  if (onchainStatus === "registered") return "publish.success_next_registered";
  if (verificationStatus === "verified") return "publish.success_next_verified";
  if (verificationStatus === "pending") return "publish.success_next_pending";
  return "publish.success_next_fallback";
}
