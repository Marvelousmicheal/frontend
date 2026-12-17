import { useEffect, useRef, useCallback } from "react";

export interface UseDialogKeyboardOptions {
  /** Whether the dialog is open. */
  isOpen?: boolean;
  /** Called when Escape is pressed. */
  onClose: () => void;
  /** Optional callback to prevent close (e.g., during payment). */
  canClose?: () => boolean;
}

/**
 * Shared dialog keyboard behavior hook.
 *
 * Provides:
 * - Focus management (saves/restores previously focused element)
 * - Focus wrapping (Tab cycles through focusable elements)
 * - Escape key handling (closes dialog)
 * - Body scroll lock
 *
 * @example
 * const dialogRef = useRef<HTMLDivElement>(null);
 * useDialogKeyboard(dialogRef, { onClose: handleClose });
 */
export function useDialogKeyboard(
  dialogRef: React.RefObject<HTMLElement>,
  options: UseDialogKeyboardOptions,
) {
  const { isOpen = true, onClose, canClose } = options;
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const FOCUSABLE_SELECTOR =
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

  // Focus management and restoration
  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    if (dialogRef.current) {
      dialogRef.current.focus();
    }

    return () => {
      if (previousFocusRef.current?.focus) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen, dialogRef]);

  // Escape key and Tab focus wrapping
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (canClose?.() === false) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          FOCUSABLE_SELECTOR,
        );
        if (focusable.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;

        if (e.shiftKey && (active === first || active === dialogRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [onClose, canClose],
  );

  useEffect(() => {
    if (!isOpen) return;

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, handleKeyDown]);

  // Lock body scroll
  useEffect(() => {
    if (!isOpen) return;

    const originalOverflow = window.getComputedStyle(document.body).overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isOpen]);
}
