import { useEffect, useRef } from "react";

let lockCount = 0;
let savedOverflow = "";

/**
 * Ref-counted body scroll lock + Escape key handler for dialogs and drawers.
 * Safe when multiple overlays stack or unmount in any order.
 */
export function useDialogLock(
  active: boolean,
  onEscape?: () => void,
  options?: { capture?: boolean },
): void {
  const capture = options?.capture ?? false;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;

    if (lockCount === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    lockCount += 1;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (capture) e.stopPropagation();
      onEscapeRef.current?.();
    };
    window.addEventListener("keydown", onKeyDown, capture);

    return () => {
      window.removeEventListener("keydown", onKeyDown, capture);
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        document.body.style.overflow = savedOverflow;
      }
    };
  }, [active, capture]);
}
