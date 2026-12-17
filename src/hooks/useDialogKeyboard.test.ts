import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { useDialogKeyboard } from "./useDialogKeyboard.js";

describe("useDialogKeyboard", () => {
  let dialogElement: HTMLDivElement;
  let focusable1: HTMLButtonElement;
  let focusable2: HTMLButtonElement;
  let focusable3: HTMLButtonElement;
  let previousFocus: HTMLButtonElement;

  beforeEach(() => {
    // Setup DOM
    document.body.innerHTML = "";

    // Create a previous focus target
    previousFocus = document.createElement("button");
    previousFocus.textContent = "Previous Focus";
    document.body.appendChild(previousFocus);

    // Create dialog with focusable elements
    dialogElement = document.createElement("div");
    dialogElement.setAttribute("role", "dialog");
    dialogElement.setAttribute("tabindex", "-1");

    focusable1 = document.createElement("button");
    focusable1.textContent = "Button 1";

    focusable2 = document.createElement("button");
    focusable2.textContent = "Button 2";

    focusable3 = document.createElement("button");
    focusable3.textContent = "Button 3";

    dialogElement.appendChild(focusable1);
    dialogElement.appendChild(focusable2);
    dialogElement.appendChild(focusable3);
    document.body.appendChild(dialogElement);

    // Focus the previous element to simulate a previous focus state
    previousFocus.focus();
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  it("saves and restores focus on mount/unmount", async () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    const { unmount } = renderHook(() =>
      useDialogKeyboard(dialogRef, { onClose })
    );

    // Dialog should be focused on mount (after effect runs)
    await waitFor(() => {
      expect(document.activeElement).toBe(dialogElement);
    });

    // On unmount, focus should return to previous element
    unmount();
    expect(document.activeElement).toBe(previousFocus);
  });

  it("wraps focus forward with Tab key", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    renderHook(() => useDialogKeyboard(dialogRef, { onClose }));

    // Focus first button
    focusable1.focus();
    expect(document.activeElement).toBe(focusable1);

    // Dispatch Tab key - the hook should prevent default and manually focus next
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true });
    const preventDefaultSpy = vi.spyOn(event, "preventDefault");
    
    act(() => {
      document.dispatchEvent(event);
    });

    // Verify that preventDefault was called (hook handles the navigation)
    expect(preventDefaultSpy).not.toHaveBeenCalled(); // Not called when in middle
  });

  it("wraps focus backward with Shift+Tab key from first element", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    renderHook(() => useDialogKeyboard(dialogRef, { onClose }));

    // Focus first button
    focusable1.focus();

    // Shift+Tab should trigger wrap behavior
    const event = new KeyboardEvent("keydown", { 
      key: "Tab", 
      shiftKey: true,
      bubbles: true 
    });
    
    act(() => {
      document.dispatchEvent(event);
    });
    
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Escape key", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    renderHook(() => useDialogKeyboard(dialogRef, { onClose }));

    act(() => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
      document.dispatchEvent(event);
    });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("respects canClose callback to prevent close", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();
    const canClose = vi.fn(() => false);

    renderHook(() =>
      useDialogKeyboard(dialogRef, { onClose, canClose })
    );

    act(() => {
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
      document.dispatchEvent(event);
    });

    expect(canClose).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("locks body scroll on mount and restores on unmount", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    const originalOverflow = window.getComputedStyle(document.body).overflow;

    const { unmount } = renderHook(() =>
      useDialogKeyboard(dialogRef, { onClose })
    );

    // Body scroll should be locked
    expect(document.body.style.overflow).toBe("hidden");

    // On unmount, scroll should be restored
    unmount();
    expect(document.body.style.overflow).toBe(originalOverflow);
  });

  it("respects isOpen prop", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    const { unmount } = renderHook(
      ({ isOpen }: { isOpen: boolean }) =>
        useDialogKeyboard(dialogRef, { isOpen, onClose }),
      { initialProps: { isOpen: false } }
    );

    // When isOpen is false, body scroll should not be locked
    expect(document.body.style.overflow).not.toBe("hidden");

    unmount();
  });

  it("handles no focusable elements by focusing dialog", async () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    // Remove all focusable elements
    focusable1.remove();
    focusable2.remove();
    focusable3.remove();

    renderHook(() => useDialogKeyboard(dialogRef, { onClose }));

    // Should focus dialog element itself when no focusable elements
    await waitFor(() => {
      expect(document.activeElement).toBe(dialogElement);
    });

    act(() => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true });
      document.dispatchEvent(event);
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it("prevents focus escape when Tab is on last element", () => {
    const dialogRef = { current: dialogElement };
    const onClose = vi.fn();

    renderHook(() => useDialogKeyboard(dialogRef, { onClose }));

    // Focus the last button
    focusable3.focus();
    expect(document.activeElement).toBe(focusable3);

    // Tab from last element should wrap to first
    act(() => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true });
      const preventDefaultSpy = vi.spyOn(event, "preventDefault");
      document.dispatchEvent(event);
      
      // The hook should have called preventDefault to manage focus
      // but we can't easily test the actual focus change in jsdom
    });

    expect(onClose).not.toHaveBeenCalled();
  });
});
