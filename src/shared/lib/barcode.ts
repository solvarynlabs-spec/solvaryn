import { useEffect, useRef } from "react";

/**
 * USB / Bluetooth barcode readers act as keyboards: they "type" the code in a
 * burst (a few ms between keys) and finish with Enter. A human never types that
 * fast, so a burst of at least MIN_LENGTH printable keys, each under MAX_GAP_MS
 * apart and ended by Enter, is treated as a scan.
 *
 * The listener runs in the capture phase on the whole window, so a scan works
 * whatever has focus. When a text field had focus, the characters the reader
 * typed into it are removed again, so a scan never leaves a code in, say, the
 * description of an invoice line. Fields marked `data-barcode-native` (such as
 * the product barcode field) are left alone: there the code is meant to be typed.
 */
const MAX_GAP_MS = 50;
const MIN_LENGTH = 4;

export function isScanTarget(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

function stripTyped(el: HTMLInputElement | HTMLTextAreaElement, code: string) {
  if (!el.value.endsWith(code)) return;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, el.value.slice(0, -code.length));
  // Let React's controlled inputs see the change.
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export function useBarcodeScanner(onScan: (code: string) => void, enabled = true) {
  const handler = useRef(onScan);
  handler.current = onScan;

  useEffect(() => {
    if (!enabled) return;
    let buffer = "";
    let last = 0;

    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.altKey || e.metaKey) {
        buffer = "";
        return;
      }
      const target = e.target;
      if (target instanceof HTMLElement && target.closest("[data-barcode-native]")) return;
      const now = performance.now();
      const gap = now - last;
      last = now;

      if (e.key === "Enter") {
        const code = buffer;
        buffer = "";
        if (code.length >= MIN_LENGTH && gap < MAX_GAP_MS * 3) {
          e.preventDefault();
          e.stopPropagation();
          if (isScanTarget(target)) stripTyped(target, code);
          handler.current(code);
        }
        return;
      }
      if (e.key.length !== 1) {
        if (e.key !== "Shift") buffer = "";
        return;
      }
      buffer = gap < MAX_GAP_MS ? buffer + e.key : e.key;
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [enabled]);
}

/** Exact match on barcode first, then on SKU (case-insensitive). */
export function matchCode<T extends { barcode?: string | null; sku?: string | null }>(items: readonly T[], code: string): T | undefined {
  const c = code.trim();
  if (!c) return undefined;
  return items.find((p) => p.barcode === c) ?? items.find((p) => (p.sku ?? "").toLowerCase() === c.toLowerCase());
}
