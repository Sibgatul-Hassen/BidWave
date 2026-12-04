# BidWave

**A real-time, race-safe live auction and fundraising platform.** A whole room bids from their phones while a projector shows every bid land within milliseconds. Concurrent bids are serialised per lot and double-checked against a version number in the database, so no bid can ever be lost.

> *Every bid makes a wave.*

TypeScript end to end: a **Node.js 24 + Fastify + WebSocket + SQLite** server, and a **React 19 + Vite + three.js + Motion** client. There is no database to install and nothing to configure.

---

## Quick start

Requires **Node.js 22.18 or newer** (Node 24 recommended). Node runs the TypeScript server directly.

```bash
npm install          # installs both workspaces
npm run demo         # builds the web app, then serves everything on http://localhost:4000
```

For development with hot reload (Vite on :5173 proxies `/api` and `/ws` to the server on :4000):

```bash
npm run dev
```

| Command | What it does |
|---|---|
| `npm run demo` | Production build plus server on port 4000 |
| `npm run dev` | Server (watch mode) plus Vite dev server |
| `npm test` | 65 server tests: concurrency, engine rules, strategies, HTTP API, auth throttling, practice floor, live room demo |
| `npm run loadtest` | Fires 1,000 real HTTP bids from 100 concurrent clients at one lot and checks consistency |
| `npm run typecheck` | Strict TypeScript across server and web |
| `npm run check:ui` | UI quality gate in a real browser: measured contrast, keyboard model on every radio group and tab list, axe-core WCAG audit of every page and role, phone overflow, catching up after a dropped connection, a rehearsal of the live room demo, console errors. Exits non-zero on any failure. Uses your installed Edge (Windows) or Chrome; set `UI_CHECK_BROWSER` to override. |

### Demo accounts

All seeded demo accounts use the password **`bidwave-demo`**. The accounts are fictional and exist only for trying the system.

| Role | Usernames |
|---|---|
| Bidder | `ava`, `noah`, `mira`, `leo` |
| Seller | `atelier`, `civic` |
| Admin | `admin` |

The sign-in page also has one-click demo buttons. The `admin` account with this public password **only works on the computer running BidWave**, so nobody in the room can open the admin console from a phone. Set `ADMIN_PASSWORD` to use it from elsewhere. Clearly labelled bots (`Coral · bot`, …) keep the *BidWave Live Floor* practice event moving. They bid only on that practice event, through the real engine, and never in a lot's final 25 seconds. Their play money is never counted in "raised for causes". Set `DEMO_MODE=off` to disable them.

---

## What is in the box

**For bidders**
- A live lobby where every price, countdown and leaderboard updates over WebSockets, with no refresh.
- Three auction formats behind one abstract strategy: **English** (open ascending), **Dutch** (falling clock, first to accept wins instantly) and **Sealed** (secret bids, second-price/Vickrey).
- **Anti-sniping:** a bid in the final 10 s adds 30 s, and every screen sees the countdown jump.
- Quick-bid chips, keyboard bidding, a personal dashboard (leading, outbid, sealed, won, watching), and "you have been outbid" alerts anywhere in the app.

**For sellers**
- A seller studio to create fundraising events (cause and goal) and list lots in any format, opening now or on a delay, with live status. A lot can be edited or withdrawn until its first bid.

**For admins**
- **Bid-engine internals:** worker-pool occupancy, lock contention and version conflicts.
- **Bid volume:** a chart of accepted bids over the last hour.
- **Fraud review:** flags for bid bursts, self-bidding and two shill patterns, with a resolve action, plus a full audit log.
- **Concurrency Lab:** fires the same burst of simultaneous bids at one lot three times (no protection, version check only, full BidWave engine) and shows the lost-update count drop from dozens to zero.
- **Showcase lot:** one click creates a 90-second room auction for a presentation. Demo bots stay out of it, and the projector switches to it.
- **Moderation:** replace a rude display name on every screen at once, or withdraw any lot.

**For the room**
- An **audience/projector screen** with a huge live price, countdown ring, leading bidder, latest-bid ticker, fundraising progress and a **QR code** to join. A screen-edge glow marks anti-sniping, and a full-screen *SOLD!* moment plays when a lot closes.

**The interface**
- A live **3D point-cloud sea** (three.js shaders): every glowing buoy is a live lot, and every real bid sends a ripple across it.
- A **smart collage** that changes every 2 seconds in a staggered sweep, with a pause control.
- Rotating, correctly attributed quotes, and generative per-lot artwork with no stock photos.
- **About** and **Help** popups (with a user manual for every role) open from the footer.
- Respects `prefers-reduced-motion`, keyboard accessible, responsive down to phones, and falls back gracefully without WebGL.
- Audited with axe-core, with **zero WCAG 2.1 A/AA violations** on every page and both popups. Every text colour measures **at least 4.5:1** contrast on the surface it sits on.
- Radio groups and tab lists follow the WAI-ARIA keyboard pattern: one Tab stop, arrow keys to move, Home and End to jump to the ends.

---

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        B[Bidder phones]
        S[Seller studio]
        A[Admin console]
        P[Audience screen]
    end
    B -- "REST: place bid" --> API
    S -- REST --> API
    A -- REST --> API
    B & S & A & P -- "WebSocket subscribe" --> WS

    subgraph Server["Node.js · Fastify"]
        API[REST routes + JWT auth + zod validation]
        WS[SocketHub: topics global / event:id / lot:id]
        EX[BoundedExecutor ≤16 in flight, 2000 queued]
        MX[KeyedMutex: one FIFO lock per lot]
        EN[BidEngine + AuctionStrategy]
        CL[AuctionClock: open, close, Dutch ticks]
        FD[FraudDetector]
        LB[Leaderboard: Map + SortedList]
        PUB[Publisher: public, privacy-safe events]
    end
    API --> EX --> MX --> EN
    CL --> MX
    EN --> DB[(SQLite: version-checked writes)]
    EN --> LB
    EN --> FD
    EN --> PUB --> WS
```

### The bid path

```mermaid
sequenceDiagram
    participant Phone
    participant API as HTTP route
    participant Pool as BoundedExecutor
    participant Lock as KeyedMutex(lot)
    participant Engine as BidEngine + strategy
    participant DB as SQLite
    participant Room as Every screen

    Phone->>API: POST /api/lots/7/bids {amountCents}
    API->>Pool: submit(task), or 503 if the queue is full
    Pool->>Lock: run(lotId 7, critical section)
    Lock->>Engine: one bid at a time for lot 7
    Engine->>DB: read lot (version v)
    Engine->>Engine: validate via strategy, apply anti-sniping
    Engine->>DB: UPDATE … WHERE id = 7 AND version = v (+ insert bid) in one transaction
    Engine->>Room: publish BID_ACCEPTED (inside the lock, so order = commit order)
    Engine-->>Phone: 200 accepted, or 409 with the reason and the new minimum
```

---

## Concurrency: why no bid can be lost

The race BidWave prevents is the classic **lost update**, the same shape as two threads updating one bank balance. Two requests both read *highest bid = $500*, both decide *my bid beats $500*, and both write. One bid silently erases the other.

JavaScript runs on one thread, but every `await` between "read the highest bid" and "write the new one" is a point where another request can run. Real database drivers are asynchronous, so the window is real. BidWave closes it with two independent layers and bounds the load with a third:

1. **One lock per lot** (`server/src/concurrency/KeyedMutex.ts`). Bids on the same lot queue in strict arrival order (FIFO, so nobody starves). Bids on different lots never wait for each other, so throughput scales with the number of live lots. A global lock would serialise the whole house.
2. **Optimistic version check** (`server/src/store/SqliteLotStore.ts`). Every lot row carries a `version`. The write is `UPDATE … WHERE id = ? AND version = ?` inside one transaction with the bid insert, so a writer that bypassed the lock (another process, a future feature) could never overwrite a newer price. With the lock in place, the conflict counter stays at 0.
3. **Bounded worker pool** (`server/src/concurrency/BoundedExecutor.ts`). At most 16 bids are processed at once, and at most 2,000 wait. Beyond that the server pushes back with HTTP 503 instead of queuing without limit.

Events are published **inside** the lock, so every screen receives bids in commit order and prices never jump backwards.

### The evidence

- `npm test`, in particular `server/test/concurrency.test.ts`:
  - **500 simultaneous bids** on one lot through a store with simulated async latency.
  - **400 simultaneous bids** through the real SQLite store and the full service graph.
  - Both assert the same invariants: accepted bids strictly increase, the final price equals the highest accepted bid, and every accepted bid is stored exactly once.
- **Proof the defences matter:** the same test suite runs the unprotected engine and asserts that it *does* lose updates.
- `npm run loadtest`: 1,000 real HTTP bids from 100 concurrent clients, then a consistency check.
- **Admin → Concurrency Lab:** the same comparison, live on screen. A typical run of 200 bids gives:
  - no protection: about 70 lost updates;
  - version check only: 0 lost, but about 199 bidders bounced with conflicts;
  - BidWave engine: **0 lost, 0 conflicts**.

---

## Design notes

| Concern | Choice |
|---|---|
| OOP design | `AuctionStrategy` (abstract) → `EnglishAuction`, `DutchAuction`, `SealedBidAuction`. The engine never branches on format (Strategy + Factory patterns). |
| Leaderboard | `Map<bidderId, entry>` (O(1) "this bidder's best") plus a binary-search `SortedList` (O(log n) placement, O(k) ordered top-k). Reads dominate, because every bid broadcasts the top 5, so this beats a heap. See `engine/Leaderboard.ts`. |
| Fraud heuristics | Bid velocity (throttled and flagged); self-bidding (blocked); seller-affinity shill (3+ closed lots from one seller, at least 80% of bids, never wins); shill pair (6+ back-and-forth exchanges across 3+ lots, neither ever wins). The seed data contains a real shill pattern, so the admin panel has something to show. |
| Money and time | Integer cents and epoch milliseconds everywhere. No floating-point money. |
| Security | scrypt password hashing; HS256 JWT; roles enforced on the server (sellers cannot bid, nobody can self-register as admin); zod validation; strict CSP and security headers; generic error messages (internals only in server logs). The login throttle is per account, race-safe and hard-capped in memory: 5 wrong passwords lock an account for 30 s, at most 10 parallel checks run per account, and at most 10,000 accounts are tracked. Locked accounts are never evicted. Logins take the same time whether or not the username exists, so usernames cannot be probed. A simultaneous duplicate registration returns 409, not 500. |
| Privacy | Accounts need only a username, display name and password. No email, no IP logging, no analytics, no third-party requests. Fonts are self-hosted and QR codes are generated locally. |
| Real-time | Plain WebSockets (`@fastify/websocket`) with topic subscriptions, heartbeats and client reconnection with exponential backoff. Every live page refetches its data after reconnecting, so nothing missed while offline stays on screen. Countdowns use a server-synchronised clock, so every screen agrees. |

### Data model

`users` · `events` (cause, goal) · `lots` (strategy, prices, Dutch clock, `version`) · `bids` (accepted and rejected attempts) · `watchlist` · `audit_log` · `fraud_flags`. See `server/src/db/schema.ts`.

---

## Project structure

```
server/                 Node 24 + Fastify (TypeScript, run directly by Node)
  src/concurrency/      KeyedMutex, BoundedExecutor
  src/strategies/       AuctionStrategy + English / Dutch / Sealed
  src/engine/           BidEngine, AuctionClock, Leaderboard, FraudDetector, RaceLab
  src/store/            LotStore interface, SQLite and in-memory implementations
  src/realtime/         SocketHub (WebSockets), publisher (public payloads)
  src/routes/           auth, public, bidder, seller, admin
  src/db/               schema, seed data, demo catalogue
  test/                 node:test suites
  scripts/loadtest.ts   HTTP load test
web/                    React 19 + Vite + three.js + Motion
  src/components/       HeroScene (3D sea), LiveCollage, QuoteCarousel, Modal, …
  src/pages/            Home, Auctions, Event, Lot, Audience, Auth, Account, Seller, Admin
  src/styles/           design tokens, components, pages
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address. Phones on the same Wi-Fi can open `http://<this-machine's-LAN-address>:4000`. |
| `DB_PATH` | `server/.data/bidwave.db` | SQLite file (git-ignored) |
| `JWT_SECRET` | generated | 32+ characters. If unset, a random secret is generated on first boot and kept in the git-ignored data folder. |
| `ADMIN_PASSWORD` | none | Replaces the demo password of the `admin` account and lets it sign in from any device. 8+ characters. Needed in Docker or on a host. |
| `DEMO_MODE` | `on` | `off` disables demo bots and auto-listed practice lots |
| `CURRENCY` | `USD` | ISO currency code for display |

Set these in your shell, or copy `.env.example` to `.env` in the repo root (git-ignored). Real environment variables take precedence over the file.

To reset the demo data, stop the server and delete `server/.data/`. It is re-seeded on the next start.

## Deployment

A multi-stage `Dockerfile` is included:

```bash
docker build -t bidwave .
docker run -p 4000:4000 -e ADMIN_PASSWORD=choose-your-own -v bidwave-data:/app/server/.data bidwave
```

## Running a live room demo

1. On the computer running BidWave, open **Audience** on the projector and press full screen. The QR code uses this computer's network address, so phones on the same Wi-Fi can open it. If Windows asks, allow Node.js on private networks.
2. In another window, sign in as `admin` and press **Start a 90-second showcase lot**. The projector switches to it by itself.
3. The room scans the QR code, signs in with a demo bidder (or creates an account) and outbids each other. Late bids trigger anti-sniping on every screen.
4. Afterwards, run the **Concurrency Lab** to show what would have happened without the per-lot lock.
