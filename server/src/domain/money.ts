let currency = 'USD';
let formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency });

export function setCurrency(code: string): void {
  currency = code;
  formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency });
}

export function getCurrency(): string {
  return currency;
}

/** Format integer cents for messages, for example 12550 becomes "$125.50". */
export function formatCents(cents: number): string {
  return formatter.format(cents / 100);
}

/** Upper bound on any single bid. It stops absurd values long before integers lose precision. */
export const MAX_BID_CENTS = 100_000_000; // 1,000,000.00
