import { motion } from 'motion/react';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';

/**
 * The keyboard model from the WAI-ARIA Authoring Practices for radio groups
 * and tabs. The group is a single Tab stop (roving tabindex: only the selected
 * item has tabIndex 0). Arrow keys move focus *and* selection, wrapping around,
 * and Home/End jump to the ends.
 */
export function useRovingKeys(count: number, active: number, select: (index: number) => void) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  return (index: number) => ({
    ref: (el: HTMLElement | null) => {
      refs.current[index] = el;
    },
    tabIndex: index === active ? 0 : -1,
    onKeyDown: (event: KeyboardEvent) => {
      let next: number;
      switch (event.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          next = (index + 1) % count;
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
          next = (index - 1 + count) % count;
          break;
        case 'Home':
          next = 0;
          break;
        case 'End':
          next = count - 1;
          break;
        default:
          return;
      }
      event.preventDefault();
      select(next);
      refs.current[next]?.focus();
    },
  });
}

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
}

interface SegmentedProps<T extends string> {
  /** `radio` for a choice inside a form, `tab` for switching a view. */
  kind: 'radio' | 'tab';
  label: string;
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Shared-layout id for the sliding highlight. Must be unique on the page. */
  thumbId: string;
  className?: string;
  /** Tabs only: ids become `${idPrefix}-${value}`, so a tabpanel can reference them. */
  idPrefix?: string;
  /** Tabs only: the id of the panel these tabs control. */
  controls?: string;
}

/** Segmented control with a spring-animated highlight and full keyboard support. */
export function Segmented<T extends string>({ kind, label, options, value, onChange, thumbId, className = '', idPrefix, controls }: SegmentedProps<T>) {
  const active = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const item = useRovingKeys(options.length, active, (i) => onChange(options[i]!.value));

  return (
    <div className={`segmented ${className}`} role={kind === 'radio' ? 'radiogroup' : 'tablist'} aria-label={label}>
      {options.map((option, i) => {
        const selected = option.value === value;
        const aria =
          kind === 'radio'
            ? { 'aria-checked': selected }
            : { 'aria-selected': selected, id: idPrefix ? `${idPrefix}-${option.value}` : undefined, 'aria-controls': controls };
        return (
          <button key={option.value} type="button" role={kind} {...aria} onClick={() => onChange(option.value)} {...item(i)}>
            {selected && <motion.span layoutId={thumbId} className="seg-thumb" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
