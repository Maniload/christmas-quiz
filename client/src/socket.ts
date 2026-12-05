import { useEffect, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, ServerToClient } from '../../shared/types.ts';

export const socket: Socket<ServerToClient, ClientToServer> = io({
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
});

export function useConnected(): boolean {
  const [connected, setConnected] = useState(socket.connected);
  useEffect(() => {
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    socket.on('connect', on);
    socket.on('disconnect', off);
    return () => {
      socket.off('connect', on);
      socket.off('disconnect', off);
    };
  }, []);
  return connected;
}

/** Runs `fn` now (if connected) and after every reconnect. */
export function useOnConnect(fn: () => void, deps: unknown[] = []) {
  useEffect(() => {
    if (socket.connected) fn();
    socket.on('connect', fn);
    return () => {
      socket.off('connect', fn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      /* private mode etc. */
    }
  },
};
