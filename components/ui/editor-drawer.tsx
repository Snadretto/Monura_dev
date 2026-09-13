"use client";

import React, { useEffect, useRef, type ReactNode } from "react";

type EditorDrawerProps = {
  open: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
};

function focusableElements(dialog: HTMLDialogElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(
    'button, a[href], input:not([type="hidden"]), select, textarea, summary, [tabindex]'
  )).filter((element) => !element.matches(':disabled, [tabindex="-1"]') &&
    !element.closest('[hidden], .hidden, [inert]') &&
    !Array.from(dialog.querySelectorAll('details:not([open])')).some((details) =>
      details.contains(element) && element !== details.querySelector("summary")
    ) && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");
}

/** Native modal semantics/inert background, with explicit focus restoration and keyboard handling. */
export function EditorDrawer({ open, label, onClose, children }: EditorDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    document.body.style.overflow = "hidden";
    const targets = focusableElements(dialog);
    (targets.find((element) => element.matches("input, select, textarea")) || targets[0] || dialog).focus();
    return () => {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  return (
    <dialog ref={dialogRef} className="editor-drawer" aria-label={label} aria-modal="true" tabIndex={-1}
      onInvalidCapture={(event) => {
        let details = (event.target as HTMLElement).closest("details");
        while (details) { details.open = true; details = details.parentElement?.closest("details") || null; }
      }}
      onCancel={(event) => { event.preventDefault(); onCloseRef.current(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onCloseRef.current();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        if (event.key !== "Tab") return;
        const targets = focusableElements(event.currentTarget);
        const first = targets[0];
        const last = targets[targets.length - 1];
        if (!first) { event.preventDefault(); event.currentTarget.focus(); }
        else if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault(); first.focus();
        }
      }}>
      {children}
    </dialog>
  );
}
