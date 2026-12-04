/**
 * Core domain types. Money is always an integer number of cents and time is
 * always epoch milliseconds, so arithmetic never touches floating point.
 */

export const ROLES = ['ADMIN', 'SELLER', 'BIDDER'] as const;
export type Role = (typeof ROLES)[number];

export const STRATEGIES = ['ENGLISH', 'DUTCH', 'SEALED'] as const;
export type StrategyType = (typeof STRATEGIES)[number];

export type LotStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED';

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: Role;
  trust_score: number;
  is_demo: number;
  created_at: number;
}

export interface EventRow {
  id: number;
  owner_id: number;
  title: string;
  cause: string;
  description: string;
  goal_cents: number;
  accent: string;
  is_practice: number;
  created_at: number;
}

export interface LotRow {
  id: number;
  event_id: number;
  seller_id: number;
  title: string;
  description: string;
  category: string;
  art_seed: number;
  strategy: StrategyType;
  starting_cents: number;
  min_increment_cents: number;
  current_cents: number;
  current_bidder_id: number | null;
  /** Dutch only: lowest price the clock will fall to. */
  floor_cents: number;
  /** Dutch only: how much the asking price drops per step. */
  drop_cents: number;
  /** Dutch only: milliseconds between price drops. */
  drop_interval_ms: number;
  starts_at: number;
  ends_at: number;
  original_ends_at: number;
  extensions: number;
  bid_count: number;
  status: LotStatus;
  winner_id: number | null;
  final_cents: number | null;
  /** 1 for a short room auction started by an admin: demo bots stay out and the projector follows it. */
  is_showcase: number;
  /** 1 when the seller or an admin took the lot down. */
  withdrawn: number;
  version: number;
  created_at: number;
}

export interface BidRow {
  id: number;
  lot_id: number;
  bidder_id: number;
  amount_cents: number;
  placed_at: number;
  accepted: number;
  reason: string | null;
}

/** Fields that may change on an existing lot. Strategies only touch the bidding fields. */
export type LotPatch = Partial<
  Pick<
    LotRow,
    | 'current_cents'
    | 'current_bidder_id'
    | 'ends_at'
    | 'extensions'
    | 'status'
    | 'winner_id'
    | 'final_cents'
    | 'withdrawn'
    | 'title'
    | 'description'
    | 'category'
  >
>;

export type RejectCode =
  | 'NOT_FOUND'
  | 'NOT_ACTIVE'
  | 'SELF_BID'
  | 'TOO_LOW'
  | 'TOO_FAST'
  | 'CONFLICT'
  | 'INVALID';
