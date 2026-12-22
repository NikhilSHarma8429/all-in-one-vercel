export const LIMITS = { name: 32, roomName: 60, chat: 500, queue: 100, members: 50 } as const;

/** WebSocket close codes after which the client must not reconnect. */
export const CLOSE = { signedOut: 4001, kicked: 4003, notFound: 4004, full: 4009 } as const;
