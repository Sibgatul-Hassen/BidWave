import type { LotRow } from '../domain/types.ts';

export interface AcceptedBid {
  id: number;
  bidderId: number;
  amountCents: number;
  placedAt: number;
}

/**
 * Domain events emitted by the engine and clock. They carry raw rows. The
 * realtime layer turns them into public, privacy-safe payloads (for example,
 * sealed-bid amounts are never broadcast).
 */
export type DomainEvent =
  | { kind: 'bid'; lot: LotRow; bid: AcceptedBid; extended: boolean }
  | { kind: 'opened'; lot: LotRow }
  | { kind: 'created'; lot: LotRow }
  | { kind: 'updated'; lot: LotRow }
  | { kind: 'closed'; lot: LotRow }
  | { kind: 'price'; lot: LotRow; askingCents: number; nextDropAt: number | null };

export type Publish = (event: DomainEvent) => void;
