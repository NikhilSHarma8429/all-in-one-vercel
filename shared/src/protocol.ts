import { z } from 'zod';
import { LIMITS } from './constants.ts';
import type { Playback } from './playback.ts';

export const videoIdSchema = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
const itemId = z.string().max(40);
const userId = z.string().max(40);
const seconds = z.number().min(0).max(60 * 60 * 24 * 7);

export const clientMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ping'), id: z.number() }),
  z.object({ t: z.literal('play') }),
  z.object({ t: z.literal('pause') }),
  z.object({ t: z.literal('seek'), position: seconds }),
  // itemId on these makes a double click by two people count once.
  z.object({ t: z.literal('skip'), itemId }),
  z.object({ t: z.literal('ended'), itemId }),
  z.object({ t: z.literal('queue.add'), videoId: videoIdSchema }),
  z.object({ t: z.literal('queue.remove'), itemId }),
  z.object({ t: z.literal('queue.move'), itemId, to: z.number().int().min(0).max(LIMITS.queue) }),
  z.object({ t: z.literal('queue.play'), itemId }),
  z.object({ t: z.literal('chat'), text: z.string().trim().min(1).max(LIMITS.chat) }),
  z.object({ t: z.literal('control'), mode: z.enum(['everyone', 'host']) }),
  z.object({ t: z.literal('host'), userId }),
  z.object({ t: z.literal('kick'), userId }),
]);
export type ClientMessage = z.infer<typeof clientMessage>;
export type ControlMode = 'everyone' | 'host';

export interface User { id: string; name: string; guest: boolean }
export interface Video { videoId: string; title: string; channel: string; duration: number | null }
export interface QueueItem extends Video { id: string; addedBy: { id: string; name: string } }
export interface ChatMessage { id: string; userId: string; name: string; text: string; at: number }

export interface RoomState {
  code: string;
  name: string;
  hostId: string | null;
  controlMode: ControlMode;
  current: QueueItem | null;
  playback: Playback;
  queue: QueueItem[];
  members: User[];
}

export type ServerMessage =
  | { t: 'welcome'; you: User; room: RoomState; chat: ChatMessage[]; now: number }
  | { t: 'pong'; id: number; now: number }
  | { t: 'room'; room: Partial<RoomState> }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'error'; code: string; message: string };

export interface AppInfo {
  user: User | null;
  googleClientId: string | null;
  search: boolean;
  guestsCanCreate: boolean;
}
