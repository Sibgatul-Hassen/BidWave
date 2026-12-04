import { useEffect, useState } from 'react';
import { api } from './api.ts';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The address to put in QR codes. Phones cannot open `localhost`, so when the
 * screen is opened that way we ask the server for this computer's address on
 * the local network. `reachable` is false when there is none.
 */
export function useJoinOrigin(): { origin: string; reachable: boolean } {
  const { protocol, hostname, port, origin } = window.location;
  const local = LOCAL.includes(hostname);
  const [lanHost, setLanHost] = useState<string | null>(null);
  useEffect(() => {
    if (!local) return;
    api<{ lanHost: string | null }>('/meta')
      .then((m) => setLanHost(m.lanHost))
      .catch(() => {});
  }, [local]);
  if (!local) return { origin, reachable: true };
  return lanHost ? { origin: `${protocol}//${lanHost}${port ? `:${port}` : ''}`, reachable: true } : { origin, reachable: false };
}
