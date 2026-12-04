import type { StrategyType } from '../domain/types.ts';
import type { AuctionStrategy } from './AuctionStrategy.ts';
import { DutchAuction } from './DutchAuction.ts';
import { EnglishAuction } from './EnglishAuction.ts';
import { SealedBidAuction } from './SealedBidAuction.ts';

const registry: Record<StrategyType, AuctionStrategy> = {
  ENGLISH: new EnglishAuction(),
  DUTCH: new DutchAuction(),
  SEALED: new SealedBidAuction(),
};

/** Factory: strategies are stateless, so one shared instance per format is enough. */
export function strategyFor(type: StrategyType): AuctionStrategy {
  const strategy = registry[type];
  if (!strategy) throw new Error(`Unknown auction strategy: ${type}`);
  return strategy;
}

export { AuctionStrategy } from './AuctionStrategy.ts';
export { DutchAuction, EnglishAuction, SealedBidAuction };
