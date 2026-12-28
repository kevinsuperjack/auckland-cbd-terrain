import { useEffect, useRef, type RefObject } from 'react';

/** Escape closes, Tab stays inside, and focus returns to the button that opened the dialog. */
export function useDialog(open: boolean, sheet: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !sheet.current) return;
      const items = [
        ...sheet.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], select, textarea, input:not([type="file"])'),
      ].filter((el) => el.getClientRects().length > 0);
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === sheet.current)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    const opener = document.activeElement as HTMLElement | null;
    sheet.current?.focus();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [open, sheet]);
}
