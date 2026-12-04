export type Role = 'ADMIN' | 'SELLER' | 'BIDDER';
export type StrategyType = 'ENGLISH' | 'DUTCH' | 'SEALED';
export type LotStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED';

export interface User {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  trustScore: number;
}

export interface Lot {
  id: number;
  eventId: number;
  eventTitle: string | null;
  sellerId: number;
  sellerName: string | null;
  title: string;
  description: string;
  category: string;
  artSeed: number;
  strategy: StrategyType;
  strategyLabel: string;
  status: LotStatus;
  startsAt: number;
  endsAt: number;
  originalEndsAt: number;
  extensions: number;
  bidCount: number;
  startingCents: number;
  minIncrementCents: number;
  currentCents: number | null;
  minNextCents: number;
  leaderId: number | null;
  leaderName: string | null;
  winnerId: number | null;
  winnerName: string | null;
  finalCents: number | null;
  /** A short room auction started by an admin. The audience screen follows it. */
  showcase: boolean;
  withdrawn: boolean;
  dutch: { floorCents: number; dropCents: number; dropIntervalMs: number; nextDropAt: number | null } | null;
}

export interface AuctionEvent {
  id: number;
  title: string;
  cause: string;
  description: string;
  goalCents: number;
  accent: string;
  ownerId: number;
  ownerName: string | null;
  raisedCents: number;
  inPlayCents: number;
  lotCount: number;
  liveCount: number;
  closedCount: number;
  /** Bot-driven practice floor: shown, but never counted as money raised for causes. */
  practice: boolean;
  showcaseLive: boolean;
}

export interface Standing {
  rank: number;
  bidderId: number;
  name: string;
  amountCents: number;
}

export interface PublicBid {
  id: number;
  lotId: number;
  bidderName: string | null;
  amountCents: number | null;
  placedAt: number;
}

export interface Activity {
  id: number;
  lotId: number;
  lotTitle: string;
  eventId: number;
  strategy: StrategyType;
  sealed: boolean;
  bidderName: string | null;
  amountCents: number | null;
  placedAt: number;
}

export interface LiveStats {
  now: number;
  liveLots: number;
  totalBids: number;
  bidsLastHour: number;
  activeBiddersHour: number;
  raisedCents: number;
  inPlayCents: number;
  featured: Lot[];
  activity: Activity[];
  events: AuctionEvent[];
  engine: { conflicts: number; accepted: number; extensions: number; lockAcquisitions: number; contended: number; workers: number };
}

export interface LotDetail {
  now: number;
  lot: Lot;
  event: AuctionEvent;
  leaderboard: Standing[] | null;
  recentBids: PublicBid[];
  viewer: { watching: boolean; myBestCents: number | null; isSeller: boolean } | null;
}

export type BidResponse =
  | { status: 'ACCEPTED'; amountCents: number; extended: boolean; lot: Lot }
  | { status: 'REJECTED'; code: string; message: string; minNextCents: number | null; lot: Lot | null };

/** Messages pushed over the WebSocket. */
export type LiveMessage =
  | { type: 'HELLO' | 'SUBSCRIBED' | 'PONG' | 'REFRESH'; data: unknown; now: number }
  | { type: 'BID_ACCEPTED'; data: { lot: Lot; activity: Activity; leaderboard: Standing[] | null }; now: number }
  | { type: 'SEALED_BID'; data: { lot: Lot; activity: Activity }; now: number }
  | { type: 'TIMER_EXTENDED'; data: { lot: Lot; lotId: number; endsAt: number; extensions: number }; now: number }
  | { type: 'PRICE_DROP'; data: { lot: Lot; lotId: number; askingCents: number; nextDropAt: number | null }; now: number }
  | { type: 'LOT_CLOSED'; data: { lot: Lot; leaderboard: Standing[] | null }; now: number }
  | { type: 'LOT_OPENED' | 'LOT_CREATED'; data: { lot: Lot }; now: number }
  | { type: 'EVENT_PROGRESS'; data: { event: AuctionEvent }; now: number };
