import { z } from 'zod';
import { badRequest, notFound } from '../domain/errors.ts';
import { MAX_BID_CENTS } from '../domain/money.ts';
import { STRATEGIES } from '../domain/types.ts';

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw badRequest(issue?.message ?? 'The request was not valid.');
  }
  return result.data;
}

export function parseId(raw: string | undefined, what = 'Item'): number {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw notFound(what);
  return id;
}

export const CATEGORIES = ['Art', 'Craft', 'Experience', 'Tech', 'Food', 'Travel', 'Music', 'Sport', 'Books', 'Collectible'] as const;
const ACCENTS = ['flare', 'mint', 'gold', 'sky'] as const;

const cents = (label: string, min: number) =>
  z
    .number({ error: `${label} must be a number.` })
    .int(`${label} must be a whole number of cents.`)
    .min(min, `${label} is too low.`)
    .max(MAX_BID_CENTS, `${label} is too high.`);

export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_.-]{3,24}$/, 'Usernames are 3–24 characters: letters, numbers, dot, dash or underscore.'),
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters.').max(40, 'Display name is too long.'),
  password: z.string().min(8, 'Passwords need at least 8 characters.').max(128, 'That password is too long.'),
  role: z.enum(['BIDDER', 'SELLER'], { error: 'Choose bidder or seller.' }),
});

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Enter your username.').max(64),
  password: z.string().min(1, 'Enter your password.').max(128),
});

export const bidSchema = z.object({ amountCents: cents('Bid', 1) });

export const createEventSchema = z.object({
  title: z.string().trim().min(3, 'Give the event a title (3+ characters).').max(80),
  cause: z.string().trim().min(3, 'Describe the cause in a few words.').max(140),
  description: z.string().trim().max(600).optional().default(''),
  goalCents: cents('Goal', 1_000),
  accent: z.enum(ACCENTS).optional().default('flare'),
});

const lotText = {
  title: z.string().trim().min(3, 'Give the lot a title (3+ characters).').max(80),
  description: z.string().trim().min(10, 'Add a short description (10+ characters).').max(600),
  category: z.enum(CATEGORIES, { error: 'Pick a category.' }),
};
export const editLotSchema = z.object(lotText);

export const createLotSchema = z
  .object({
    ...lotText,
    strategy: z.enum(STRATEGIES, { error: 'Pick an auction format.' }),
    startingCents: cents('Starting price', 100),
    minIncrementCents: cents('Minimum increment', 50),
    durationMinutes: z.number().min(1, 'Lots run for at least 1 minute.').max(7 * 24 * 60, 'Lots run for at most a week.'),
    startsInMinutes: z.number().min(0).max(7 * 24 * 60).optional().default(0),
    floorCents: cents('Floor price', 100).optional(),
    dropCents: cents('Price drop', 50).optional(),
    dropIntervalSeconds: z.number().int().min(2).max(3_600).optional(),
  })
  .refine((v) => v.strategy !== 'DUTCH' || (v.floorCents && v.dropCents && v.dropIntervalSeconds), {
    message: 'Dutch auctions need a floor price, a price drop and a drop interval.',
  });

export const labSchema = z.object({
  bidders: z.number().int().min(2).max(200).optional(),
  bidsPerBidder: z.number().int().min(1).max(20).optional(),
  latencyMs: z.number().int().min(0).max(50).optional(),
});

export const showcaseSchema = z.object({
  title: z.string().trim().min(3).max(80).optional(),
  startingCents: cents('Starting price', 100).optional(),
  durationSeconds: z.number().int().min(30).max(600).optional(),
});
