let currency = 'USD';
let money = new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2, minimumFractionDigits: 0 });
let moneyExact = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2 });

export function setCurrency(code: string) {
  currency = code;
  money = new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2, minimumFractionDigits: 0 });
  moneyExact = new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2 });
}

/** 12550 -> "$125.50", 12500 -> "$125". */
export function formatMoney(cents: number | null | undefined): string {
  if (cents == null) return '—';
  return cents % 100 === 0 ? money.format(cents / 100) : moneyExact.format(cents / 100);
}

export function currencySymbol(): string {
  return money.formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$';
}

/** Parse a user-typed amount ("125", "125.5", "$1,250.00") to integer cents, or null. */
export function parseMoney(input: string): number | null {
  const cleaned = input.replace(/[^\d.]/g, '');
  if (!cleaned || (cleaned.match(/\./g)?.length ?? 0) > 1) return null;
  const value = Math.round(Number(cleaned) * 100);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Countdown text: "2h 05m", "4m 09s", "0:09". */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return '0:00';
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `0:${String(s).padStart(2, '0')}`;
}

export function timeAgo(timestamp: number, now: number): string {
  const s = Math.max(0, Math.round((now - timestamp) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function clockTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0);
