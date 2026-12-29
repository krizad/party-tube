import type { QueueItem } from '@partytube/shared-types';

export const validCode = (code: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(code);
export const normalizeCode = (code: string) => code.toUpperCase().replace(/[\s-]/g, '');

export function readList<T>(key: string): T[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

export function saveList(key: string, items: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items));
    return true;
  } catch { return false; }
}

export interface RecentRoom { code: string; title: string; host: boolean }
export const roomKey = 'partytube_recent_rooms';
export function rememberRoom(room: RecentRoom) {
  const rest = readList<RecentRoom>(roomKey).filter(r => r.code !== room.code || r.host !== room.host);
  saveList(roomKey, [room, ...rest].slice(0, 4));
}

const temporaryKeys = new Map<string, string>();
export function guestKey(code: string) {
  const key = 'partytube_guest_' + code;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const random = Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
  try {
    const current = localStorage.getItem(key);
    if (current && /^[0-9a-f]{48}$/.test(current)) return current;
    localStorage.setItem(key, random);
  } catch {
    if (temporaryKeys.has(key)) return temporaryKeys.get(key);
    temporaryKeys.set(key, random);
  }
  return random;
}

export function waitMinutes(queue: QueueItem[], index: number, remaining: number) {
  const before = queue.slice(0, index);
  if (remaining <= 0 || before.some(item => !item.durationSeconds)) return null;
  return Math.ceil(before.reduce((sum, song) => sum + song.durationSeconds, remaining) / 60);
}
