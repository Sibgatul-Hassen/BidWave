import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  width?: number;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible dialog:
 *  - the close (×) button sits at the top-left, as the brief asks;
 *  - Esc, a backdrop click or the × closes it;
 *  - focus moves inside, Tab is trapped, and focus returns to the trigger on close;
 *  - page scroll is locked while open (no layout shift from the scrollbar);
 *  - it flies out of the element that opened it, and back into it on close.
 */
export function Modal({ open, onClose, title, icon, children, width = 780 }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const origin = useRef({ x: 0, y: 24 });
  const wasOpen = useRef(false);
  const reduce = useReducedMotion();

  // Capture the trigger in the same render that opens the dialog, so the
  // fly-out starts from the button that was clicked (motion reads `initial` on mount).
  if (open && !wasOpen.current && typeof document !== 'undefined') {
    const trigger = document.activeElement as HTMLElement | null;
    returnFocus.current = trigger;
    if (trigger && trigger !== document.body) {
      const r = trigger.getBoundingClientRect();
      origin.current = { x: r.left + r.width / 2 - window.innerWidth / 2, y: r.top + r.height / 2 - window.innerHeight / 2 };
    } else {
      origin.current = { x: 0, y: 24 };
    }
  }
  wasOpen.current = open;

  useEffect(() => {
    if (!open) return;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    const { overflow, paddingRight } = document.body.style;
    document.body.style.overflow = 'hidden';
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 30);

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const items = [...panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      returnFocus.current?.focus?.();
    };
  }, [open, onClose]);

  const hidden = reduce
    ? { opacity: 0 }
    : { opacity: 0, scale: 0.35, x: origin.current.x, y: origin.current.y, filter: 'blur(8px)' };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="modal-root">
          <motion.div
            className="modal-backdrop"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35 }}
          />
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="modal-panel"
            style={{ width: `min(100%, ${width}px)` }}
            initial={hidden}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0, filter: 'blur(0px)' }}
            exit={hidden}
            transition={{ type: 'spring', stiffness: 260, damping: 28, mass: 0.9 }}
          >
            <div className="modal-head">
              <button ref={closeRef} type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Close dialog">
                <X size={18} strokeWidth={2.4} />
              </button>
              {icon}
              <h2 id={titleId} className="display modal-title">
                {title}
              </h2>
            </div>
            <div className="modal-body">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
