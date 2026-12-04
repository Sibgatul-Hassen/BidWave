import type { FastifyInstance } from 'fastify';
import type { RawData, WebSocket } from 'ws';

interface Client {
  socket: WebSocket;
  topics: Set<string>;
  alive: boolean;
}

const TOPIC = /^(global|lot:\d{1,9}|event:\d{1,9})$/;
const MAX_TOPICS = 64;
const MAX_MESSAGE_BYTES = 4 * 1024;

/**
 * WebSocket fan-out hub. WebSockets are plain TCP sockets made practical:
 * one long-lived TCP connection per client, upgraded from HTTP, with framed
 * messages. Clients subscribe to topics (`global`, `event:<id>`, `lot:<id>`)
 * and receive only what they asked for. Subscribing is read-only and public;
 * all writes (bids) go through authenticated HTTP.
 */
export class SocketHub {
  readonly #clients = new Set<Client>();
  #heartbeat: NodeJS.Timeout | null = null;

  register(app: FastifyInstance): void {
    app.get('/ws', { websocket: true }, (socket) => {
      const client: Client = { socket, topics: new Set(['global']), alive: true };
      this.#clients.add(client);
      this.#send(client, 'HELLO', { topics: [...client.topics] });

      socket.on('pong', () => {
        client.alive = true;
      });
      socket.on('message', (raw) => this.#onMessage(client, raw));
      const drop = () => this.#clients.delete(client);
      socket.on('close', drop);
      socket.on('error', drop);
    });
  }

  #onMessage(client: Client, raw: RawData): void {
    const size = Array.isArray(raw) ? raw.reduce((n, b) => n + b.length, 0) : (raw as Buffer).byteLength;
    if (size > MAX_MESSAGE_BYTES) return;
    let message: { type?: unknown; topics?: unknown };
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const topics = Array.isArray(message.topics)
      ? message.topics.filter((t): t is string => typeof t === 'string' && TOPIC.test(t))
      : [];
    switch (message.type) {
      case 'subscribe':
        for (const t of topics) if (client.topics.size < MAX_TOPICS) client.topics.add(t);
        this.#send(client, 'SUBSCRIBED', { topics: [...client.topics] });
        break;
      case 'unsubscribe':
        for (const t of topics) client.topics.delete(t);
        break;
      case 'ping':
        this.#send(client, 'PONG', {});
        break;
      default:
        break;
    }
  }

  #send(client: Client, type: string, data: unknown): void {
    if (client.socket.readyState === 1) client.socket.send(JSON.stringify({ type, data, now: Date.now() }));
  }

  /** Send one message to every client subscribed to at least one of `topics` (each client gets it once). */
  broadcast(topics: string[], type: string, data: unknown): void {
    if (this.#clients.size === 0) return;
    const payload = JSON.stringify({ type, data, now: Date.now() });
    for (const client of this.#clients) {
      if (client.socket.readyState !== 1) continue;
      if (topics.some((t) => client.topics.has(t))) client.socket.send(payload);
    }
  }

  /** Ping every 25 s; drop clients that never answered the previous ping. */
  startHeartbeat(intervalMs = 25_000): void {
    if (this.#heartbeat) return;
    this.#heartbeat = setInterval(() => {
      for (const client of this.#clients) {
        if (!client.alive) {
          client.socket.terminate();
          this.#clients.delete(client);
          continue;
        }
        client.alive = false;
        client.socket.ping();
      }
    }, intervalMs);
    this.#heartbeat.unref();
  }

  stop(): void {
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
    for (const client of this.#clients) client.socket.close(1001, 'Server shutting down');
    this.#clients.clear();
  }

  get size(): number {
    return this.#clients.size;
  }
}
