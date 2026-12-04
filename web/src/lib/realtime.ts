import { useEffect, useRef, useSyncExternalStore } from 'react';
import { syncServerTime } from './clock.ts';
import type { LiveMessage, Lot } from './types.ts';

/** The lot a live message is about, if any. */
export function lotFromMessage(message: LiveMessage): Lot | null {
  switch (message.type) {
    case 'BID_ACCEPTED':
    case 'SEALED_BID':
    case 'TIMER_EXTENDED':
    case 'PRICE_DROP':
    case 'LOT_CLOSED':
    case 'LOT_OPENED':
    case 'LOT_CREATED':
      return message.data.lot;
    default:
      return null;
  }
}

export type ConnectionStatus = 'idle' | 'connecting' | 'live' | 'reconnecting';
type Handler = (message: LiveMessage) => void;

/**
 * One WebSocket per tab, shared by every component.
 *  - Topics are reference-counted: two components watching `lot:7` share one subscription.
 *  - On a dropped connection it reconnects with exponential backoff plus
 *    jitter and re-subscribes to everything. The server does not replay missed
 *    messages, so pages refetch their data through `useRefetch`. That is how a
 *    phone that loses Wi-Fi for a moment catches up.
 */
class RealtimeClient {
  #socket: WebSocket | null = null;
  #topics = new Map<string, number>();
  #handlers = new Set<Handler>();
  #status: ConnectionStatus = 'idle';
  #statusListeners = new Set<() => void>();
  #attempt = 0;
  #retryTimer: number | null = null;
  #pingTimer: number | null = null;
  #hasConnected = false;
  #refetchListeners = new Set<() => void>();

  get status(): ConnectionStatus {
    return this.#status;
  }

  #setStatus(status: ConnectionStatus) {
    this.#status = status;
    for (const listener of this.#statusListeners) listener();
  }

  onStatus = (listener: () => void) => {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  };

  onRefetch(listener: () => void): () => void {
    this.#refetchListeners.add(listener);
    return () => void this.#refetchListeners.delete(listener);
  }

  #ensure() {
    if (this.#socket || this.#retryTimer !== null) return;
    this.#setStatus(this.#attempt === 0 ? 'connecting' : 'reconnecting');
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    this.#socket = socket;

    socket.onopen = () => {
      this.#attempt = 0;
      this.#setStatus('live');
      this.#send({ type: 'subscribe', topics: [...this.#topics.keys()] });
      this.#pingTimer = window.setInterval(() => this.#send({ type: 'ping' }), 20_000);
      if (this.#hasConnected) for (const listener of this.#refetchListeners) listener();
      this.#hasConnected = true;
    };
    socket.onmessage = (event) => {
      let message: LiveMessage;
      try {
        message = JSON.parse(event.data as string);
      } catch {
        return;
      }
      syncServerTime(message.now);
      if (message.type === 'REFRESH') for (const listener of this.#refetchListeners) listener();
      for (const handler of this.#handlers) handler(message);
    };
    socket.onclose = () => {
      if (this.#pingTimer !== null) window.clearInterval(this.#pingTimer);
      this.#pingTimer = null;
      this.#socket = null;
      if (this.#handlers.size === 0) {
        this.#setStatus('idle');
        return;
      }
      this.#setStatus('reconnecting');
      const delay = Math.min(10_000, 500 * 2 ** this.#attempt) * (0.75 + Math.random() * 0.5);
      this.#attempt++;
      this.#retryTimer = window.setTimeout(() => {
        this.#retryTimer = null;
        this.#ensure();
      }, delay);
    };
    socket.onerror = () => socket.close();
  }

  #send(payload: unknown) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(payload));
  }

  subscribe(topics: string[], handler: Handler): () => void {
    this.#handlers.add(handler);
    const added: string[] = [];
    for (const topic of topics) {
      const count = this.#topics.get(topic) ?? 0;
      this.#topics.set(topic, count + 1);
      if (count === 0) added.push(topic);
    }
    this.#ensure();
    if (added.length) this.#send({ type: 'subscribe', topics: added });

    return () => {
      this.#handlers.delete(handler);
      const removed: string[] = [];
      for (const topic of topics) {
        const count = (this.#topics.get(topic) ?? 1) - 1;
        if (count <= 0) {
          this.#topics.delete(topic);
          if (topic !== 'global') removed.push(topic);
        } else this.#topics.set(topic, count);
      }
      if (removed.length) this.#send({ type: 'unsubscribe', topics: removed });
    };
  }
}

export const realtime = new RealtimeClient();

/** Subscribe a component to live topics. The handler may change between renders without re-subscribing. */
export function useLive(topics: (string | null | undefined | false)[], handler: Handler): void {
  const ref = useRef(handler);
  ref.current = handler;
  const key = topics.filter(Boolean).join('|');
  useEffect(() => {
    const list = key ? key.split('|') : [];
    return realtime.subscribe(list, (message) => ref.current(message));
  }, [key]);
}

/**
 * Run `refetch` when this page may be out of date: the connection came back
 * after a drop, or the server announced a rare change (an edited lot, a hidden name).
 */
export function useRefetch(refetch: () => void): void {
  const ref = useRef(refetch);
  ref.current = refetch;
  useEffect(() => realtime.onRefetch(() => ref.current()), []);
}

export function useConnectionStatus(): ConnectionStatus {
  return useSyncExternalStore(realtime.onStatus, () => realtime.status, () => 'idle');
}
