import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import type { FastifyRequest } from 'fastify';

const plain = (address: string) => address.trim().replace(/^::ffff:/, '').replace(/%.*$/, '');

function isOwnAddress(address: string): boolean {
  const ip = plain(address);
  if (ip === '::1' || ip.startsWith('127.')) return true;
  return Object.values(networkInterfaces()).some((list) => list?.some((i) => plain(i.address) === ip));
}

/**
 * Was this request made on the computer that runs BidWave? Addresses are only
 * compared, never stored. A local proxy (Vite, ngrok) appends the real client
 * to X-Forwarded-For, so its last entry decides. The header is ignored when the
 * connection itself comes from another machine, so a phone cannot fake it.
 */
export function isLocalRequest(request: FastifyRequest): boolean {
  if (!isOwnAddress(request.ip)) return false;
  const forwarded = [request.headers['x-forwarded-for'] ?? []].flat().join(',').split(',').filter(Boolean).at(-1);
  return forwarded ? isOwnAddress(forwarded) : true;
}

/**
 * The address phones on the same network can reach, or null when offline.
 * Connecting a UDP socket sends nothing; it only asks the system which network
 * card it would use, which skips virtual adapters (Docker, WSL, VPN tools).
 */
export function lanAddress(): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    const finish = (address: string | null) => {
      socket.close();
      resolve(address && !address.startsWith('127.') && address !== '0.0.0.0' ? address : null);
    };
    socket.once('error', () => finish(null));
    socket.connect(9, '192.0.2.1', () => finish(socket.address().address));
  });
}
