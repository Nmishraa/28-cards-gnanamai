import { WebSocket } from 'ws';
import { GameEngine } from './game-engine.js';
import { GameState, PlayerSeat, Suit, Card, ChatMessage, PublicRoomSummary, PendingJoinRequest, JoinRequestStatus, MatchmakingPlayerSummary, MatchmakingStatusPayload } from '../shared/types.js';
import { BotAI } from './bot-ai.js';

export interface ConnectedClient {
  ws: WebSocket;
  playerId: string;
  playerName: string;
  seat: PlayerSeat;
  roomId: string;
  sessionId?: string;
}

export interface JoinRoomOptions {
  sessionId?: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  isPracticeMode?: boolean;
  isTournament?: boolean;
  tournamentStage?: 1 | 2 | 3;
  isPublicMatch?: boolean;
  requiresApproval?: boolean;
  createRoom?: boolean;
}

interface InternalJoinRequest extends PendingJoinRequest {
  ws: WebSocket;
  sessionId?: string;
}

interface MatchmakingQueueEntry {
  ws: WebSocket;
  sessionId: string;
  playerName: string;
  avatar: string;
  joinedAt: number;
}

export interface RoomManagerOptions {
  lobbyGraceMs?: number;
  quickMatchGraceMs?: number;
  emptyRoomCleanupMs?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  disableTimers?: boolean;
}

export class RoomManager {
  private rooms: Map<string, GameEngine> = new Map();
  private clients: Map<string, ConnectedClient> = new Map(); // wsKey -> client
  private roomClients: Map<string, Set<WebSocket>> = new Map(); // roomId -> Set<ws>
  private botTimeouts: Map<string, NodeJS.Timeout> = new Map();
  private cleanupTimeouts: Map<string, NodeJS.Timeout> = new Map();
  private lobbyGraceTimers: Map<string, NodeJS.Timeout> = new Map(); // `${roomId}:${seat}` -> grace timer
  private quickMatchAbandonTimers: Map<string, NodeJS.Timeout> = new Map(); // `${roomId}:${seat}` -> abandon timer
  private matchmakingQueue: MatchmakingQueueEntry[] = [];
  private lastHeartbeat: Map<string, number> = new Map(); // wsKey -> epoch ms
  private publicRoomMeta: Map<string, { createdAt: number }> = new Map();
  private roomLastActivity: Map<string, number> = new Map();
  private roomJoinRequests: Map<string, InternalJoinRequest[]> = new Map(); // roomId -> join requests
  private declinedSessions: Map<string, Set<string>> = new Map(); // roomId -> Set<sessionId or wsKey>
  private readonly lobbyGraceMs: number;
  private readonly quickMatchGraceMs: number;
  private readonly emptyRoomCleanupMs: number;
  private readonly heartbeatTimeoutMs: number;
  private static readonly MAX_ROOMS = 500;
  private static readonly MAX_PLAYERS_PER_ROOM = 4;

  constructor(options?: RoomManagerOptions) {
    this.lobbyGraceMs = options?.lobbyGraceMs ?? 20_000; // 20-second temporary disconnect grace period
    this.quickMatchGraceMs = options?.quickMatchGraceMs ?? 90_000; // 90-second Quick Match reconnect grace period
    this.emptyRoomCleanupMs = options?.emptyRoomCleanupMs ?? 60_000; // 60-second empty room cleanup
    this.heartbeatTimeoutMs = options?.heartbeatTimeoutMs ?? 20_000;
    const heartbeatIntervalMs = options?.heartbeatIntervalMs ?? 5_000;

    if (!options?.disableTimers) {
      // Periodically clean up empty/abandoned rooms (> 30 min inactive) to prevent memory exhaustion
      const sweepInterval = setInterval(() => this.cleanupStaleRooms(), 10 * 60 * 1000);
      if (typeof sweepInterval.unref === 'function') {
        sweepInterval.unref();
      }

      // Heartbeat & presence monitor: detect silent disconnects / dead sockets automatically
      const hbInterval = setInterval(() => this.sweepStaleConnections(), heartbeatIntervalMs);
      if (typeof hbInterval.unref === 'function') {
        hbInterval.unref();
      }
    }
  }

  public getActiveRoomCount(): number {
    return this.rooms.size;
  }

  /**
   * Update socket presence timestamp on connect, WS message, PING, or native PONG
   */
  public touchHeartbeat(ws: WebSocket): void {
    this.lastHeartbeat.set(this.getWsKey(ws), Date.now());
  }

  /**
   * Sweep disconnected or timed-out sockets so ghost players never freeze a waiting room
   */
  public sweepStaleConnections(now: number = Date.now()): number {
    let evicted = 0;
    for (const [wsKey, client] of Array.from(this.clients.entries())) {
      const ws = client.ws;
      const lastSeen = this.lastHeartbeat.get(wsKey) ?? now;
      const isClosed = (ws as any)?.readyState !== 1;
      const isTimedOut = now - lastSeen > this.heartbeatTimeoutMs;

      if (isClosed || isTimedOut) {
        evicted += 1;
        this.handleSocketDisconnect(ws);
        try {
          if (typeof (ws as any)?.terminate === 'function') {
            (ws as any).terminate();
          } else if (typeof (ws as any)?.close === 'function' && (ws as any).readyState === 1) {
            (ws as any).close(1001, 'Heartbeat timeout');
          }
        } catch { /* ignore */ }
      } else {
        try {
          if (typeof (ws as any)?.ping === 'function') {
            (ws as any).ping();
          }
        } catch { /* ignore */ }
      }
    }

    // Also purge pending join requests whose sockets have already closed
    for (const [roomId, list] of Array.from(this.roomJoinRequests.entries())) {
      const before = list.length;
      const alive = list.filter(req => req.status !== 'pending' || (req.ws as any)?.readyState === 1);
      if (alive.length !== before) {
        this.roomJoinRequests.set(roomId, alive);
        const engine = this.rooms.get(roomId);
        if (engine) this.broadcastRoomState(roomId, engine.state);
      }
    }

    return evicted;
  }

  private destroyRoom(roomId: string): void {
    const botTimer = this.botTimeouts.get(roomId);
    if (botTimer) {
      clearTimeout(botTimer);
      this.botTimeouts.delete(roomId);
    }
    const cleanupTimer = this.cleanupTimeouts.get(roomId);
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      this.cleanupTimeouts.delete(roomId);
    }
    for (let s = 0; s < 4; s++) {
      this.cancelLobbyGraceTimer(roomId, s as PlayerSeat);
      this.cancelQuickMatchAbandonTimer(roomId, s as PlayerSeat);
    }
    this.rooms.delete(roomId);
    this.roomClients.delete(roomId);
    this.publicRoomMeta.delete(roomId);
    this.roomLastActivity.delete(roomId);
    this.roomJoinRequests.delete(roomId);
    this.declinedSessions.delete(roomId);
  }

  private cancelLobbyGraceTimer(roomId: string, seat: PlayerSeat): void {
    const gKey = `${roomId}:${seat}`;
    const timer = this.lobbyGraceTimers.get(gKey);
    if (timer) {
      clearTimeout(timer);
      this.lobbyGraceTimers.delete(gKey);
    }
  }

  private cancelQuickMatchAbandonTimer(roomId: string, seat: PlayerSeat): void {
    const qKey = `${roomId}:${seat}`;
    const timer = this.quickMatchAbandonTimers.get(qKey);
    if (timer) {
      clearTimeout(timer);
      this.quickMatchAbandonTimers.delete(qKey);
    }
  }

  private cancelEmptyRoomCleanup(roomId: string): void {
    const pending = this.cleanupTimeouts.get(roomId);
    if (pending) {
      clearTimeout(pending);
      this.cleanupTimeouts.delete(roomId);
    }
  }

  private scheduleEmptyRoomCleanup(roomId: string, delayMs?: number): void {
    this.cancelEmptyRoomCleanup(roomId);
    const waitMs = delayMs ?? this.emptyRoomCleanupMs;
    const timer = setTimeout(() => {
      this.cleanupTimeouts.delete(roomId);
      const activeSockets = this.roomClients.get(roomId);
      if (!activeSockets || activeSockets.size === 0) {
        this.destroyRoom(roomId);
      }
    }, waitMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.cleanupTimeouts.set(roomId, timer);
  }

  private cleanupStaleRooms(): void {
    const now = Date.now();
    const STALE_MS = 30 * 60 * 1000;
    for (const [roomId, lastTs] of Array.from(this.roomLastActivity.entries())) {
      const sockets = this.roomClients.get(roomId);
      if ((!sockets || sockets.size === 0) && now - lastTs > STALE_MS) {
        this.destroyRoom(roomId);
      }
    }
  }

  /**
   * Build a viewer-specific sanitized copy of GameState:
   * - Never exposes any player's sessionId (prevents seat hijacking)
   * - Never exposes undealt deck cards
   * - Masks opponent hands as opaque face-down card placeholders (preserving exact hand.length)
   * - Hides concealed trump suit/card from non-bidders until revealed
   */
  public sanitizeStateForSeat(state: GameState, viewerSeat: PlayerSeat): GameState {
    const hideTrump = !state.trump.isRevealed && state.trump.bidderSeat !== viewerSeat;
    const sanitizedPlayers = state.players.map((p, idx) => {
      const { sessionId: _redactedSessionId, ...safePlayer } = p;
      if (idx === viewerSeat) {
        return { ...safePlayer };
      }
      return {
        ...safePlayer,
        hand: p.hand.map((_, cardIdx) => ({
          id: `HIDDEN_${idx}_${cardIdx}`,
          suit: 'SPADES' as Suit,
          rank: '7' as const,
          pointValue: 0,
          rankPower: 0
        }))
      };
    });

    const sanitizedTrump = hideTrump
      ? {
          isRevealed: false,
          bidderSeat: state.trump.bidderSeat
        }
      : { ...state.trump };

    const rawRequests = this.roomJoinRequests.get(state.roomId) || [];
    const safeJoinRequests: PendingJoinRequest[] = rawRequests.map(({ ws: _ws, sessionId: _sid, ...pub }) => ({ ...pub }));

    return {
      ...state,
      deck: [],
      players: sanitizedPlayers,
      trump: sanitizedTrump,
      pendingJoinRequests: safeJoinRequests
    };
  }

  /**
   * Returns all actively connected human seats (live sockets) in a room
   */
  public getConnectedHumanSeats(roomId: string): PlayerSeat[] {
    const seatSet = new Set<PlayerSeat>();
    for (const c of this.clients.values()) {
      if (c.roomId === roomId) {
        seatSet.add(c.seat);
      }
    }
    return Array.from(seatSet);
  }

  /**
   * Returns all occupied human seats in a room (actively connected + seats held in 20s LOBBY grace period, max 4)
   */
  public getOccupiedHumanSeats(roomId: string): PlayerSeat[] {
    const seatSet = new Set<PlayerSeat>(this.getConnectedHumanSeats(roomId));
    const engine = this.rooms.get(roomId);
    if (engine && engine.state.phase === 'LOBBY') {
      for (const p of engine.state.players) {
        if (!p.isBot && p.isDisconnectedGrace && p.sessionId) {
          seatSet.add(p.seat);
        }
      }
    }
    return Array.from(seatSet);
  }

  private findNextVacantSeat(roomId: string, requestedSeat?: PlayerSeat): PlayerSeat | undefined {
    const occupied = new Set(this.getOccupiedHumanSeats(roomId));
    if (occupied.size >= RoomManager.MAX_PLAYERS_PER_ROOM) {
      return undefined;
    }
    if (requestedSeat !== undefined && requestedSeat >= 0 && requestedSeat <= 3 && !occupied.has(requestedSeat)) {
      return requestedSeat;
    }
    const seatOrder: PlayerSeat[] = [0, 2, 1, 3];
    return seatOrder.find(s => !occupied.has(s));
  }

  private sendJson(ws: WebSocket, payload: unknown): void {
    try {
      if (ws && (ws as any).readyState === 1) {
        ws.send(JSON.stringify(payload));
      }
    } catch { /* ignore closed socket */ }
  }

  public allocateFreshRoomId(prefix: string = 'RM'): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = prefix;
      for (let i = 0; i < 4; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    return `${prefix}${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }

  /**
   * Entry point for WebSocket JOIN_ROOM:
   * - Solo, Public Match, Host creating a new/empty room, or seated player reconnecting -> seats immediately (strict max 4)
   * - Guest joining an existing private room -> creates a real-time Pending Join Request for Host approval
   */
  public handleJoinRoom(
    ws: WebSocket,
    roomId: string,
    playerName: string,
    requestedSeat?: PlayerSeat,
    avatar?: string,
    startFresh: boolean = false,
    options?: JoinRoomOptions
  ): { status: JoinRequestStatus; client?: ConnectedClient; requestId?: string; message?: string } {
    const isSolo = roomId === 'SOLO_ROOM' || roomId.startsWith('solo');
    const isPublic = Boolean(options?.isPublicMatch);
    let targetRoomId = roomId;
    let engine = this.rooms.get(targetRoomId);
    let existingSockets = this.roomClients.get(targetRoomId);
    let isNewOrEmpty = !engine || !existingSockets || existingSockets.size === 0;

    // When host explicitly creates a new table, never dump them into a colliding or already-active room
    if (options?.createRoom && !isSolo && !isPublic) {
      if (!isNewOrEmpty || (engine && engine.state.phase !== 'LOBBY')) {
        targetRoomId = this.allocateFreshRoomId('RM');
        engine = this.rooms.get(targetRoomId);
        existingSockets = this.roomClients.get(targetRoomId);
        isNewOrEmpty = true;
      }
    }

    // Existing Quick Match rooms only allow the 4 matched players to reconnect via sessionId
    if (engine && engine.state.settings.mode === 'QUICK_MATCH') {
      const canReclaim = Boolean(
        options?.sessionId &&
        !startFresh &&
        engine.state.players.some(p => p.sessionId === options.sessionId && !p.isBot)
      );
      if (!canReclaim) {
        this.sendJson(ws, { type: 'ERROR', message: 'Cannot join an active Quick Match.' });
        this.sendJson(ws, {
          type: 'JOIN_STATUS',
          status: 'room_full',
          roomId: targetRoomId,
          message: 'This Quick Match is private to its 4 matched players.'
        });
        return { status: 'room_full', message: 'Cannot join an active Quick Match.' };
      }
      const reclaimedClient = this.addClient(ws, targetRoomId, playerName, requestedSeat, avatar, false, options);
      if (!reclaimedClient) {
        return { status: 'room_full', message: 'Unable to reconnect to match.' };
      }
      return { status: 'accepted', client: reclaimedClient };
    }

    // Check if this is an already-seated player reconnecting with their sessionId
    const isSeatedReconnect = Boolean(
      engine &&
      options?.sessionId &&
      !startFresh &&
      engine.state.players.some(p => p.sessionId === options.sessionId && (!p.isBot || p.isDisconnectedGrace))
    );

    if (isSolo || isPublic || isNewOrEmpty || isSeatedReconnect) {
      const client = this.addClient(ws, targetRoomId, playerName, requestedSeat, avatar, startFresh, options);
      if (!client) {
        return { status: 'room_full', message: 'Room is full. No seats are available.' };
      }
      return { status: 'accepted', client };
    }

    // Existing private multiplayer room: queue a Host Approval Join Request!
    return this.submitJoinRequest(ws, targetRoomId, playerName, avatar || '🤠', options?.sessionId);
  }

  /**
   * Submit a join request to an existing private room; notifies Host in real time
   */
  public submitJoinRequest(
    ws: WebSocket,
    roomId: string,
    playerName: string,
    avatar: string = '🤠',
    sessionId?: string
  ): { status: JoinRequestStatus; requestId: string; message: string } {
    const engine = this.rooms.get(roomId);
    if (!engine) {
      this.sendJson(ws, { type: 'ERROR', message: 'Room not found.' });
      return { status: 'declined', requestId: '', message: 'Room not found.' };
    }

    // Prevent duplicate join request if this socket/session is already seated in the room
    const existingClient = this.clients.get(this.getWsKey(ws));
    if (existingClient && existingClient.roomId === roomId) {
      return { status: 'accepted', requestId: '', message: 'Already seated in this room.' };
    }
    if (sessionId && engine.state.players.some(p => p.sessionId === sessionId && !p.isBot && p.isConnected)) {
      return { status: 'accepted', requestId: '', message: 'Already seated in this room.' };
    }

    const list = this.roomJoinRequests.get(roomId) || [];

    // Avoid duplicate active pending request from the same socket or sessionId
    const existingPending = list.find(r =>
      r.status === 'pending' &&
      (r.ws === ws || (sessionId && r.sessionId === sessionId))
    );
    if (existingPending) {
      existingPending.ws = ws;
      existingPending.playerName = playerName || existingPending.playerName;
      existingPending.avatar = avatar || existingPending.avatar;
      this.sendJson(ws, {
        type: 'JOIN_STATUS',
        status: 'pending',
        requestId: existingPending.requestId,
        roomId,
        message: 'Join request pending. Waiting for host approval...',
        occupiedCount: this.getOccupiedHumanSeats(roomId).length,
        maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
      });
      this.broadcastRoomState(roomId, engine.state);
      return { status: 'pending', requestId: existingPending.requestId, message: 'Waiting for host approval...' };
    }

    const requestId = `req_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    const occupiedCount = this.getOccupiedHumanSeats(roomId).length;
    const isGameAlreadyInProgress = engine.state.phase !== 'LOBBY';

    const req: InternalJoinRequest = {
      requestId,
      roomId,
      playerName: playerName || 'Guest',
      avatar: avatar || '🤠',
      status: isGameAlreadyInProgress ? 'room_full' : 'pending',
      requestedAt: Date.now(),
      ws,
      sessionId
    };

    list.push(req);
    this.roomJoinRequests.set(roomId, list);
    this.roomLastActivity.set(roomId, Date.now());

    if (isGameAlreadyInProgress) {
      this.sendJson(ws, {
        type: 'JOIN_STATUS',
        status: 'room_full',
        requestId,
        roomId,
        message: 'Room is full or match already in progress. No seats are available.',
        occupiedCount,
        maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
      });
    } else {
      this.sendJson(ws, {
        type: 'JOIN_STATUS',
        status: 'pending',
        requestId,
        roomId,
        message: 'Join request sent! Waiting for host approval...',
        occupiedCount,
        maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
      });
    }

    // Notify Host & lobby in real time with updated pendingJoinRequests
    this.broadcastRoomState(roomId, engine.state);
    return {
      status: req.status,
      requestId,
      message: req.status === 'pending' ? 'Join request sent! Waiting for host approval...' : 'Room is full.'
    };
  }

  /**
   * Host accepts or declines a pending join request (atomic 4-seat enforcement)
   */
  public respondToJoinRequest(
    hostWs: WebSocket,
    requestId: string,
    action: 'accept' | 'decline'
  ): { ok: boolean; status: JoinRequestStatus; reason?: string; seat?: PlayerSeat } {
    const hostClient = this.getClient(hostWs);
    if (!hostClient) {
      this.sendJson(hostWs, { type: 'ERROR', message: 'Not connected to a room.' });
      return { ok: false, status: 'declined', reason: 'NOT_IN_ROOM' };
    }

    const { roomId } = hostClient;
    const engine = this.rooms.get(roomId);
    if (!engine) {
      return { ok: false, status: 'declined', reason: 'ROOM_NOT_FOUND' };
    }

    const hostSeat = engine.state.hostSeat ?? 0;
    if (hostClient.seat !== hostSeat) {
      this.sendJson(hostWs, { type: 'ERROR', message: 'Only the room host can accept or decline join requests.' });
      return { ok: false, status: 'declined', reason: 'NOT_HOST' };
    }

    const list = this.roomJoinRequests.get(roomId) || [];
    const req = list.find(r => r.requestId === requestId);
    if (!req) {
      this.sendJson(hostWs, { type: 'ERROR', message: 'Join request not found.' });
      return { ok: false, status: 'declined', reason: 'REQUEST_NOT_FOUND' };
    }

    // Prevent re-processing an already accepted or declined request
    if (req.status === 'accepted') {
      return { ok: false, status: 'accepted', reason: 'ALREADY_ACCEPTED', seat: req.assignedSeat };
    }
    if (req.status === 'declined') {
      this.sendJson(hostWs, { type: 'ERROR', message: 'This join request was already declined.' });
      return { ok: false, status: 'declined', reason: 'ALREADY_DECLINED' };
    }

    if (action === 'decline') {
      req.status = 'declined';
      const declined = this.declinedSessions.get(roomId) || new Set<string>();
      declined.add(req.sessionId || this.getWsKey(req.ws));
      this.declinedSessions.set(roomId, declined);

      this.sendJson(req.ws, {
        type: 'JOIN_STATUS',
        status: 'declined',
        requestId: req.requestId,
        roomId,
        message: 'Your join request was declined by the host.'
      });
      this.broadcastRoomState(roomId, engine.state);
      return { ok: true, status: 'declined' };
    }

    // ACTION === 'accept' (ATOMIC CAPACITY & DUPLICATE CHECK)
    if (engine.state.phase !== 'LOBBY') {
      req.status = 'room_full';
      this.sendJson(hostWs, { type: 'ERROR', message: 'Room is full.' });
      this.sendJson(req.ws, {
        type: 'JOIN_STATUS',
        status: 'room_full',
        requestId: req.requestId,
        roomId,
        message: 'Room is full. Match has already started.'
      });
      this.broadcastRoomState(roomId, engine.state);
      return { ok: false, status: 'room_full', reason: 'GAME_STARTED' };
    }

    // Ensure requester is not already seated (prevents duplicate players)
    const alreadySeatedByWs = this.clients.get(this.getWsKey(req.ws))?.roomId === roomId;
    const alreadySeatedBySession = Boolean(
      req.sessionId && engine.state.players.some(p => p.sessionId === req.sessionId && !p.isBot && p.isConnected)
    );
    if (alreadySeatedByWs || alreadySeatedBySession) {
      req.status = 'accepted';
      this.broadcastRoomState(roomId, engine.state);
      return { ok: false, status: 'accepted', reason: 'ALREADY_SEATED' };
    }

    // Atomic check for vacant seat (strictly max 4 including Host)
    const occupiedSeats = this.getOccupiedHumanSeats(roomId);
    const vacantSeat = this.findNextVacantSeat(roomId);
    if (occupiedSeats.length >= RoomManager.MAX_PLAYERS_PER_ROOM || vacantSeat === undefined) {
      req.status = 'room_full';
      this.sendJson(hostWs, { type: 'ERROR', message: 'Room is full.' });
      this.sendJson(req.ws, {
        type: 'JOIN_STATUS',
        status: 'room_full',
        requestId: req.requestId,
        roomId,
        message: 'Room is full. No seats are available.',
        occupiedCount: occupiedSeats.length,
        maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
      });
      this.broadcastRoomState(roomId, engine.state);
      return { ok: false, status: 'room_full', reason: 'ROOM_FULL' };
    }

    // Seat the approved player atomically in the exact same synchronous tick
    const seatedClient = this.addClient(
      req.ws,
      roomId,
      req.playerName,
      vacantSeat,
      req.avatar,
      false,
      { sessionId: req.sessionId }
    );

    if (!seatedClient) {
      req.status = 'room_full';
      this.sendJson(hostWs, { type: 'ERROR', message: 'Room is full.' });
      this.sendJson(req.ws, {
        type: 'JOIN_STATUS',
        status: 'room_full',
        requestId: req.requestId,
        roomId,
        message: 'Room is full. No seats are available.'
      });
      this.broadcastRoomState(roomId, engine.state);
      return { ok: false, status: 'room_full', reason: 'ROOM_FULL' };
    }

    // Remove from declined set if previously declined and now newly approved
    if (req.sessionId) {
      this.declinedSessions.get(roomId)?.delete(req.sessionId);
    }
    this.declinedSessions.get(roomId)?.delete(this.getWsKey(req.ws));

    req.status = 'accepted';
    req.assignedSeat = seatedClient.seat;

    this.sendJson(req.ws, {
      type: 'JOIN_STATUS',
      status: 'accepted',
      requestId: req.requestId,
      roomId,
      seat: seatedClient.seat,
      message: 'Accepted by host! Entering lobby...'
    });

    this.broadcastRoomState(roomId, engine.state);
    return { ok: true, status: 'accepted', seat: seatedClient.seat };
  }

  public getJoinRequests(roomId: string): PendingJoinRequest[] {
    const raw = this.roomJoinRequests.get(roomId) || [];
    return raw.map(({ ws: _ws, sessionId: _sid, ...pub }) => ({ ...pub }));
  }

  /**
   * Create or get a room
   */
  public getOrCreateRoom(roomId: string, mode: 'SINGLE_PLAYER' | 'MULTIPLAYER_ROOM' = 'SINGLE_PLAYER', difficulty: 'easy' | 'medium' | 'hard' = 'medium'): GameEngine {
    let engine = this.rooms.get(roomId);
    if (!engine) {
      if (this.rooms.size >= RoomManager.MAX_ROOMS) {
        this.cleanupStaleRooms();
        // If still at capacity, evict the oldest empty room
        if (this.rooms.size >= RoomManager.MAX_ROOMS) {
          for (const [id] of this.rooms.entries()) {
            const socks = this.roomClients.get(id);
            if (!socks || socks.size === 0) {
              this.rooms.delete(id);
              this.roomClients.delete(id);
              this.publicRoomMeta.delete(id);
              this.roomLastActivity.delete(id);
              break;
            }
          }
        }
      }
      engine = new GameEngine(roomId, { mode, difficulty });
      this.rooms.set(roomId, engine);
      this.roomClients.set(roomId, new Set());
      this.roomLastActivity.set(roomId, Date.now());

      // Subscribe to engine state updates to broadcast to clients and trigger bot turns
      engine.subscribe((state) => {
        this.broadcastRoomState(roomId, state);
        this.scheduleBotTurnIfNeeded(roomId, engine!);
      });

      // Single player starts round 1 immediately; multiplayer waits in LOBBY for host to start!
      if (mode === 'SINGLE_PLAYER') {
        engine.startNewRound();
      } else {
        engine.state.phase = 'LOBBY';
        engine.state.statusMessage = `Multiplayer Room ${roomId} created. Share link with friends and click Start Game to play!`;
      }
    }
    return engine;
  }

  public getRoom(roomId: string): GameEngine | undefined {
    return this.rooms.get(roomId);
  }

  /**
   * Broadcast seat-sanitized state to all connected sockets in a room
   */
  public broadcastRoomState(roomId: string, state: GameState): void {
    const sockets = this.roomClients.get(roomId);
    if (!sockets) return;
    this.roomLastActivity.set(roomId, Date.now());

    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        const client = this.clients.get(this.getWsKey(ws));
        const viewerSeat: PlayerSeat = client ? client.seat : 0;
        const safeState = this.sanitizeStateForSeat(state, viewerSeat);
        ws.send(JSON.stringify({
          type: 'GAME_STATE',
          state: safeState
        }));
      }
    }
  }

  /**
   * Broadcast chat or emoji to room
   */
  public broadcastChat(roomId: string, message: ChatMessage): void {
    const sockets = this.roomClients.get(roomId);
    if (!sockets) return;

    const payload = JSON.stringify({
      type: 'CHAT_MESSAGE',
      message
    });

    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  /**
   * Broadcast arbitrary message to all connected sockets in a room
   */
  public broadcastToRoom(roomId: string, message: any): void {
    const sockets = this.roomClients.get(roomId);
    if (!sockets) return;

    const payload = JSON.stringify(message);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  public getMatchmakingQueueSnapshot(): { count: number; maxPlayers: number; players: MatchmakingPlayerSummary[] } {
    this.pruneClosedQueueEntries();
    return {
      count: this.matchmakingQueue.length,
      maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM,
      players: this.matchmakingQueue.map(e => ({
        name: e.playerName,
        avatar: e.avatar,
        joinedAt: e.joinedAt
      }))
    };
  }

  private isSocketOpenForQueue(ws: WebSocket): boolean {
    const rs = (ws as any)?.readyState;
    return rs === undefined || rs === 1;
  }

  private pruneClosedQueueEntries(): boolean {
    const before = this.matchmakingQueue.length;
    this.matchmakingQueue = this.matchmakingQueue.filter(e => this.isSocketOpenForQueue(e.ws));
    return this.matchmakingQueue.length !== before;
  }

  private broadcastMatchmakingStatus(): void {
    this.pruneClosedQueueEntries();
    const payload: MatchmakingStatusPayload = {
      status: 'waiting',
      count: this.matchmakingQueue.length,
      maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM,
      players: this.matchmakingQueue.map(e => ({
        name: e.playerName,
        avatar: e.avatar,
        joinedAt: e.joinedAt
      }))
    };
    const msg = { type: 'MATCHMAKING_STATUS', ...payload };
    for (const entry of this.matchmakingQueue) {
      this.sendJson(entry.ws, msg);
    }
  }

  /**
   * Register a human player into the server-side Quick Match queue (strictly 4 unique players -> randomized 2v2 match).
   * Prevents duplicate queue entries and multiple simultaneous matches, and never silently adds bots.
   */
  public joinMatchmakingQueue(
    ws: WebSocket,
    params: { sessionId?: string; playerName: string; avatar?: string }
  ): { ok: boolean; status: 'waiting' | 'matched' | 'error'; count: number; roomId?: string; message?: string } {
    const sessionId = params.sessionId?.trim();
    if (!sessionId) {
      this.sendJson(ws, { type: 'ERROR', message: 'Valid player identity is required for Quick Match.' });
      return { ok: false, status: 'error', count: this.matchmakingQueue.length, message: 'Invalid session identity.' };
    }

    this.pruneClosedQueueEntries();

    // 1. Prevent multiple simultaneous active matches for the same sessionId or socket
    const existingByWs = this.clients.get(this.getWsKey(ws));
    if (existingByWs) {
      const eng = this.rooms.get(existingByWs.roomId);
      if (eng && eng.state.phase !== 'MATCH_OVER') {
        this.sendJson(ws, { type: 'ERROR', message: 'You are already in an active match.' });
        return { ok: false, status: 'error', count: this.matchmakingQueue.length, message: 'Already in active match.' };
      }
      // Detach socket from finished MATCH_OVER room before entering queue
      this.clients.delete(this.getWsKey(ws));
      this.roomClients.get(existingByWs.roomId)?.delete(ws);
    }
    for (const c of this.clients.values()) {
      if (c.sessionId === sessionId && c.ws !== ws && this.isSocketOpenForQueue(c.ws)) {
        const eng = this.rooms.get(c.roomId);
        if (eng && eng.state.phase !== 'MATCH_OVER' && !c.roomId.startsWith('solo') && c.roomId !== 'SOLO_ROOM') {
          this.sendJson(ws, { type: 'ERROR', message: 'You are already in an active match in another session.' });
          return { ok: false, status: 'error', count: this.matchmakingQueue.length, message: 'Already in active match.' };
        }
      }
    }

    // 2. Prevent duplicate queue entries (update existing entry in-place if same sessionId or ws re-registers)
    const cleanName = (params.playerName || 'Player').trim() || 'Player';
    const cleanAvatar = (params.avatar || '🤠').trim() || '🤠';
    const existingIdx = this.matchmakingQueue.findIndex(e => e.sessionId === sessionId || e.ws === ws);
    if (existingIdx >= 0) {
      this.matchmakingQueue[existingIdx].ws = ws;
      this.matchmakingQueue[existingIdx].playerName = cleanName;
      this.matchmakingQueue[existingIdx].avatar = cleanAvatar;
      this.touchHeartbeat(ws);
      this.broadcastMatchmakingStatus();
      return { ok: true, status: 'waiting', count: this.matchmakingQueue.length };
    }

    // 3. Add validated human player to FIFO queue
    this.matchmakingQueue.push({
      ws,
      sessionId,
      playerName: cleanName,
      avatar: cleanAvatar,
      joinedAt: Date.now()
    });
    this.touchHeartbeat(ws);

    // 4. Form a 4-player match immediately when 4 unique human players are ready
    const matchedRoomId = this.tryFormQuickMatch();
    if (matchedRoomId) {
      return { ok: true, status: 'matched', count: 4, roomId: matchedRoomId };
    }

    this.broadcastMatchmakingStatus();
    return { ok: true, status: 'waiting', count: this.matchmakingQueue.length };
  }

  /**
   * Remove a player from the matchmaking queue when they cancel or disconnect
   */
  public leaveMatchmakingQueue(ws: WebSocket, notifySelf: boolean = false): boolean {
    const key = this.getWsKey(ws);
    const idx = this.matchmakingQueue.findIndex(e => e.ws === ws || this.getWsKey(e.ws) === key);
    const closedPruned = this.pruneClosedQueueEntries();
    if (idx >= 0) {
      // Re-find after prune (in case index shifted)
      const curIdx = this.matchmakingQueue.findIndex(e => e.ws === ws || this.getWsKey(e.ws) === key);
      if (curIdx >= 0) {
        this.matchmakingQueue.splice(curIdx, 1);
      }
      if (notifySelf) {
        this.sendJson(ws, {
          type: 'MATCHMAKING_STATUS',
          status: 'cancelled',
          count: 0,
          maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM,
          players: []
        });
      }
      this.broadcastMatchmakingStatus();
      return true;
    }
    if (closedPruned) {
      this.broadcastMatchmakingStatus();
    }
    return false;
  }

  private tryFormQuickMatch(): string | null {
    this.pruneClosedQueueEntries();
    let lastCreatedRoomId: string | null = null;

    while (this.matchmakingQueue.length >= RoomManager.MAX_PLAYERS_PER_ROOM) {
      const group = this.matchmakingQueue.splice(0, RoomManager.MAX_PLAYERS_PER_ROOM);

      // Fairly randomize team assignments using Fisher-Yates shuffle across the 4 players
      // Seats 0 & 2 form Team 0; Seats 1 & 3 form Team 1
      for (let i = group.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = group[i];
        group[i] = group[j];
        group[j] = tmp;
      }

      const roomId = this.allocateFreshRoomId('QM');
      const engine = this.getOrCreateRoom(roomId, 'MULTIPLAYER_ROOM', 'medium');
      engine.state.settings.mode = 'QUICK_MATCH';
      engine.state.hostSeat = 0;

      const socketSet = this.roomClients.get(roomId) || new Set<WebSocket>();
      this.roomClients.set(roomId, socketSet);

      const seatedSummaries: MatchmakingPlayerSummary[] = [];

      for (let idx = 0; idx < 4; idx++) {
        const seat = idx as PlayerSeat;
        const entry = group[idx];
        const player = engine.state.players[seat];
        const playerId = `usr_${Date.now()}_${seat}_${Math.floor(Math.random() * 1000)}`;
        player.id = playerId;
        player.name = entry.playerName;
        player.avatar = entry.avatar;
        player.isBot = false;
        player.isConnected = true;
        player.isDisconnectedGrace = false;
        player.graceEndsAt = undefined;
        player.replacedPlayerName = undefined;
        player.sessionId = entry.sessionId;

        const client: ConnectedClient = {
          ws: entry.ws,
          playerId,
          playerName: entry.playerName,
          seat,
          roomId,
          sessionId: entry.sessionId
        };
        this.clients.set(this.getWsKey(entry.ws), client);
        socketSet.add(entry.ws);
        this.touchHeartbeat(entry.ws);

        seatedSummaries.push({
          name: entry.playerName,
          avatar: entry.avatar,
          joinedAt: entry.joinedAt
        });
      }

      // Deal cards & start bidding immediately at MIN_BID (16)
      engine.startNewRound();
      engine.state.statusMessage = `Quick Match ready! Teams randomized — Bidding starts now (Min 16).`;
      this.roomLastActivity.set(roomId, Date.now());

      const matchedPayload: MatchmakingStatusPayload = {
        status: 'matched',
        count: 4,
        maxPlayers: 4,
        roomId,
        players: seatedSummaries,
        message: '4/4 Players Found! Starting match...'
      };

      for (let idx = 0; idx < 4; idx++) {
        const seat = idx as PlayerSeat;
        const entry = group[idx];
        this.sendJson(entry.ws, { type: 'MATCHMAKING_STATUS', ...matchedPayload });
        this.sendJson(entry.ws, {
          type: 'WELCOME',
          seat,
          roomId,
          reconnected: false,
          state: this.sanitizeStateForSeat(engine.state, seat)
        });
      }

      this.broadcastRoomState(roomId, engine.state);
      lastCreatedRoomId = roomId;
    }

    if (lastCreatedRoomId && this.matchmakingQueue.length > 0) {
      this.broadcastMatchmakingStatus();
    }
    return lastCreatedRoomId;
  }

  /**
   * Find an open real public matchmaking room with < 4 humans in LOBBY, or create a new one.
   * Never creates fake human players — only matches real connected clients.
   */
  public findOrCreatePublicRoom(difficulty: 'easy' | 'medium' | 'hard' = 'medium'): string {
    for (const [roomId] of this.publicRoomMeta.entries()) {
      const engine = this.rooms.get(roomId);
      if (!engine || engine.state.phase !== 'LOBBY') continue;
      const humanCount = Array.from(this.clients.values()).filter(c => c.roomId === roomId).length;
      if (humanCount < 4) {
        return roomId;
      }
    }

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let roomId = 'PUB';
    for (let i = 0; i < 4; i++) {
      roomId += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const engine = this.getOrCreateRoom(roomId, 'MULTIPLAYER_ROOM', difficulty);
    engine.state.settings.mode = 'QUICK_MATCH';
    engine.state.statusMessage = `Public Table ${roomId} open! Waiting for players (open seats fill automatically).`;
    this.publicRoomMeta.set(roomId, { createdAt: Date.now() });
    return roomId;
  }

  /**
   * List currently open real public matchmaking rooms
   */
  public listPublicRooms(): PublicRoomSummary[] {
    const list: PublicRoomSummary[] = [];
    for (const [roomId, meta] of this.publicRoomMeta.entries()) {
      const engine = this.rooms.get(roomId);
      if (!engine) {
        this.publicRoomMeta.delete(roomId);
        continue;
      }
      if (engine.state.phase !== 'LOBBY') continue;
      const clientsInRoom = Array.from(this.clients.values()).filter(c => c.roomId === roomId);
      if (clientsInRoom.length === 0) continue;
      const hostSeat = engine.state.hostSeat ?? 0;
      list.push({
        roomId,
        hostName: engine.state.players[hostSeat]?.name || 'Host',
        humanCount: clientsInRoom.length,
        maxPlayers: 4,
        difficulty: engine.state.settings.difficulty,
        phase: engine.state.phase,
        createdAt: meta.createdAt
      });
    }
    return list;
  }

  /**
   * Register a connected client to a room and seat (with seamless session reconnection support)
   */
  public addClient(
    ws: WebSocket,
    roomId: string,
    playerName: string,
    requestedSeat?: PlayerSeat,
    avatar?: string,
    startFresh: boolean = false,
    options?: JoinRoomOptions
  ): ConnectedClient | null {
    const isSolo = roomId === 'SOLO_ROOM' || roomId.startsWith('solo');
    const mode = isSolo ? 'SINGLE_PLAYER' : 'MULTIPLAYER_ROOM';
    const difficulty = options?.difficulty || 'medium';
    const isNewRoom = !this.rooms.has(roomId);
    const existingSockets = this.roomClients.get(roomId);
    const wasEmpty = !existingSockets || existingSockets.size === 0;

    // Cancel any scheduled empty-room cleanup timer if a player joins or reconnects
    this.cancelEmptyRoomCleanup(roomId);

    const engine = this.getOrCreateRoom(roomId, mode, difficulty);
    if (options?.difficulty) {
      engine.state.settings.difficulty = options.difficulty;
      for (const p of engine.state.players) {
        if (p.isBot) p.botDifficulty = options.difficulty;
      }
    }
    if (options?.isPracticeMode !== undefined) {
      engine.state.settings.isPracticeMode = options.isPracticeMode;
    }
    if (options?.isTournament !== undefined) {
      engine.state.settings.isTournament = options.isTournament;
      engine.state.settings.tournamentStage = options.tournamentStage || 1;
    }
    if (options?.isPublicMatch) {
      engine.state.settings.mode = 'QUICK_MATCH';
      if (!this.publicRoomMeta.has(roomId)) {
        this.publicRoomMeta.set(roomId, { createdAt: Date.now() });
      }
    }

    let seat: PlayerSeat = 0;
    let isReconnecting = false;

    const isHumanOccupied = (s: PlayerSeat) => {
      const clientsInRoom = Array.from(this.clients.values()).filter(c => c.roomId === roomId);
      return clientsInRoom.some(c => c.seat === s);
    };

    // 1. Check for sessionId match so browser refresh or disconnect reclaims exact seat & preserves state!
    if (options?.sessionId && !startFresh) {
      const reclaimedIdx = engine.state.players.findIndex(p => p.sessionId === options.sessionId);
      if (reclaimedIdx >= 0) {
        seat = reclaimedIdx as PlayerSeat;
        isReconnecting = true;
        // Close any stale socket still bound to this seat
        for (const [wsKey, existingClient] of Array.from(this.clients.entries())) {
          if (existingClient.roomId === roomId && existingClient.seat === seat && existingClient.ws !== ws) {
            this.clients.delete(wsKey);
            this.roomClients.get(roomId)?.delete(existingClient.ws);
          }
        }
      }
    }

    if (!isReconnecting) {
      const availableSeat = this.findNextVacantSeat(roomId, requestedSeat);
      if (availableSeat === undefined) {
        this.sendJson(ws, { type: 'ERROR', message: 'Room is full.' });
        this.sendJson(ws, {
          type: 'JOIN_STATUS',
          status: 'room_full',
          roomId,
          message: 'Room is full. No seats are available.',
          occupiedCount: RoomManager.MAX_PLAYERS_PER_ROOM,
          maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
        });
        return null;
      }
      seat = availableSeat;
    }

    const playerId = isReconnecting && engine.state.players[seat].id.startsWith('usr_')
      ? engine.state.players[seat].id
      : `usr_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    engine.state.players[seat].id = playerId;
    engine.state.players[seat].name = playerName || `Player ${seat + 1}`;
    if (avatar) {
      engine.state.players[seat].avatar = avatar;
    }
    engine.state.players[seat].isBot = false;
    engine.state.players[seat].isConnected = true;
    engine.state.players[seat].isDisconnectedGrace = false;
    engine.state.players[seat].graceEndsAt = undefined;
    engine.state.players[seat].replacedPlayerName = undefined;
    if (options?.sessionId) {
      engine.state.players[seat].sessionId = options.sessionId;
    }

    // Cancel any pending 20s lobby disconnect or Quick Match abandon timer for this seat
    this.cancelLobbyGraceTimer(roomId, seat);
    this.cancelQuickMatchAbandonTimer(roomId, seat);

    if (isReconnecting) {
      // Clear any player-left prompt that belonged to this reconnected seat
      if (engine.state.playerLeftPrompt && engine.state.playerLeftPrompt.seat === seat) {
        delete engine.state.playerLeftPrompt;
      }
      // If no actively connected host exists (e.g. sole host refreshed), restore hostSeat cleanly
      const currentHostSeat = engine.state.hostSeat ?? 0;
      const isCurrentHostConnected = Array.from(this.clients.values()).some(
        c => c.roomId === roomId && c.seat === currentHostSeat
      );
      if (!isSolo && !isCurrentHostConnected) {
        engine.state.hostSeat = seat;
      }
      engine.state.statusMessage = `✅ ${engine.state.players[seat].name} reconnected to the table!`;
      engine.state.statusNotification = {
        message: `${engine.state.players[seat].name} reconnected!`,
        type: 'info',
        seat,
        reason: 'joined',
        timestamp: Date.now()
      };
    } else if (isSolo) {
      engine.state.settings.mode = 'SINGLE_PLAYER';
      if (isNewRoom || wasEmpty || startFresh) {
        engine.resetMatch();
      }
    } else {
      if (!options?.isPublicMatch) {
        engine.state.settings.mode = 'MULTIPLAYER_ROOM';
      }
      if (isNewRoom || wasEmpty) {
        if (!isNewRoom && engine.state.phase !== 'LOBBY') {
          engine.resetMatch();
        }
        this.roomJoinRequests.delete(roomId);
        this.declinedSessions.delete(roomId);
        engine.state.hostSeat = seat;
        engine.state.phase = 'LOBBY';
        engine.state.statusMessage = options?.isPublicMatch
          ? `Public Table ${roomId} ready! Waiting for players or click Start Game to fill open seats automatically.`
          : `Room ${roomId} created. Share link with friends and click Start Game to play!`;
      }
    }

    const client: ConnectedClient = { ws, playerId, playerName, seat, roomId, sessionId: options?.sessionId };
    this.clients.set(this.getWsKey(ws), client);
    this.touchHeartbeat(ws);

    let set = this.roomClients.get(roomId);
    if (!set) {
      set = new Set();
      this.roomClients.set(roomId, set);
    }
    set.add(ws);

    // Auto-start a public matchmaking table once 4 real human players have joined!
    if (options?.isPublicMatch && engine.state.phase === 'LOBBY') {
      const humanCount = Array.from(this.clients.values()).filter(c => c.roomId === roomId).length;
      if (humanCount === 4) {
        this.publicRoomMeta.delete(roomId);
        engine.startNewRound();
      }
    }

    // Send welcome and initial seat-sanitized state
    this.roomLastActivity.set(roomId, Date.now());
    ws.send(JSON.stringify({
      type: 'WELCOME',
      seat,
      roomId,
      reconnected: isReconnecting,
      state: this.sanitizeStateForSeat(engine.state, seat)
    }));

    this.broadcastRoomState(roomId, engine.state);
    this.scheduleBotTurnIfNeeded(roomId, engine);
    return client;
  }

  private reopenWaitingJoinRequests(roomId: string): void {
    const reqs = this.roomJoinRequests.get(roomId) || [];
    const occupiedCount = this.getOccupiedHumanSeats(roomId).length;
    if (occupiedCount >= RoomManager.MAX_PLAYERS_PER_ROOM) return;
    for (const req of reqs) {
      if (req.status === 'room_full' && (req.ws as any)?.readyState === 1) {
        req.status = 'pending';
        this.sendJson(req.ws, {
          type: 'JOIN_STATUS',
          status: 'pending',
          requestId: req.requestId,
          roomId,
          message: 'A seat opened up! Waiting for host approval...',
          occupiedCount,
          maxPlayers: RoomManager.MAX_PLAYERS_PER_ROOM
        });
      }
    }
  }

  private transferHostIfNeeded(roomId: string, engine: GameEngine, departingSeat: PlayerSeat, departingName: string): PlayerSeat | undefined {
    const currentHostSeat = engine.state.hostSeat ?? 0;
    if (departingSeat !== currentHostSeat) return undefined;

    const connectedSeats = this.getConnectedHumanSeats(roomId);
    const seatPriority: PlayerSeat[] = [0, 2, 1, 3];
    const nextHostSeat = seatPriority.find(s => s !== departingSeat && connectedSeats.includes(s));
    if (nextHostSeat !== undefined) {
      engine.state.hostSeat = nextHostSeat;
      const nextHostName = engine.state.players[nextHostSeat]?.name || 'Player';
      const transferMsg = `👑 ${departingName} left. Host transferred to ${nextHostName}.`;
      engine.state.statusMessage = transferMsg;
      engine.state.statusNotification = {
        message: transferMsg,
        type: 'info',
        seat: nextHostSeat,
        reason: 'joined',
        timestamp: Date.now()
      };
      return nextHostSeat;
    }
    return undefined;
  }

  private finalizeLobbySeatDeparture(roomId: string, seat: PlayerSeat, departedName: string, reason: 'left' | 'timeout'): void {
    this.cancelLobbyGraceTimer(roomId, seat);
    const engine = this.rooms.get(roomId);
    if (!engine || engine.state.phase !== 'LOBBY') return;

    // Race guard: if this seat has already reconnected with an active live socket, do NOT clear it!
    const isActivelyConnected = Array.from(this.clients.values()).some(c => c.roomId === roomId && c.seat === seat);
    if (isActivelyConnected) return;

    const p = engine.state.players[seat];
    if (!p) return;

    p.isBot = true;
    p.isConnected = false;
    p.isDisconnectedGrace = false;
    p.graceEndsAt = undefined;
    p.sessionId = undefined;
    p.name = this.getBotNameForSeat(seat);
    p.avatar = this.getBotAvatarForSeat(seat);

    const newHostSeat = this.transferHostIfNeeded(roomId, engine, seat, departedName);
    if (newHostSeat === undefined) {
      const msg = reason === 'timeout'
        ? `${departedName} did not reconnect in time and was removed. Seat is now open.`
        : `${departedName} left the waiting room. Seat is now open.`;
      engine.state.statusMessage = msg;
      engine.state.statusNotification = {
        message: msg,
        type: 'warning',
        seat,
        reason: 'quit',
        timestamp: Date.now()
      };
    }

    this.reopenWaitingJoinRequests(roomId);
    this.broadcastRoomState(roomId, engine.state);

    if (this.getConnectedHumanSeats(roomId).length === 0) {
      this.publicRoomMeta.delete(roomId);
      this.scheduleEmptyRoomCleanup(roomId);
    }
  }

  /**
   * Handle unexpected socket close / network drop / heartbeat timeout (uses 20s grace period in LOBBY)
   */
  public handleSocketDisconnect(ws: WebSocket): void {
    this.removeClient(ws, { explicit: false });
  }

  /**
   * Handle browser pagehide/beforeunload beacon departure cleanly by roomId + sessionId
   */
  public handleBeaconLeave(roomId: string, sessionId: string, explicit: boolean = false): boolean {
    if (!roomId || !sessionId) return false;
    for (const client of Array.from(this.clients.values())) {
      if (client.roomId === roomId && client.sessionId === sessionId) {
        this.removeClient(client.ws, { explicit });
        return true;
      }
    }
    // Also clean up any unseated pending join request from this session
    const reqs = this.roomJoinRequests.get(roomId);
    if (reqs) {
      const before = reqs.length;
      const remaining = reqs.filter(r => !(r.sessionId === sessionId && r.status === 'pending'));
      if (remaining.length !== before) {
        this.roomJoinRequests.set(roomId, remaining);
        const engine = this.rooms.get(roomId);
        if (engine) this.broadcastRoomState(roomId, engine.state);
        return true;
      }
    }
    return false;
  }

  /**
   * Remove client on explicit leave (`explicit: true`, default) or unexpected disconnect (`explicit: false` -> 20s LOBBY grace)
   */
  public removeClient(ws: WebSocket, opts?: { explicit?: boolean }): void {
    const explicit = opts?.explicit !== false;
    this.leaveMatchmakingQueue(ws, false);
    const key = this.getWsKey(ws);
    this.lastHeartbeat.delete(key);

    const client = this.clients.get(key);
    if (!client) {
      // Remove any pending unseated join request belonging to this departed socket
      for (const [rid, list] of Array.from(this.roomJoinRequests.entries())) {
        const before = list.length;
        const filtered = list.filter(r => !(r.ws === ws && r.status === 'pending'));
        if (filtered.length !== before) {
          this.roomJoinRequests.set(rid, filtered);
          const eng = this.rooms.get(rid);
          if (eng) this.broadcastRoomState(rid, eng.state);
        }
      }
      return;
    }

    const { roomId, seat } = client;
    this.clients.delete(key);

    const sockets = this.roomClients.get(roomId);
    if (sockets) {
      sockets.delete(ws);
    }

    const engine = this.rooms.get(roomId);
    const isSolo = roomId.startsWith('solo') || roomId === 'SOLO_ROOM';

    if (engine) {
      const p = engine.state.players[seat];
      const wasHuman = !p.isBot;
      const oldName = p.name;
      p.isConnected = false;

      // If an actual player quit or disconnected during active gameplay:
      // Quick Match preserves seats for disconnected human players (no silent bots) and ends safely if abandoned
      if (wasHuman && engine.state.phase !== 'LOBBY' && engine.state.phase !== 'MATCH_OVER') {
        if (engine.state.settings.mode === 'QUICK_MATCH') {
          if (!explicit && client.sessionId) {
            p.isDisconnectedGrace = true;
            p.graceEndsAt = Date.now() + this.quickMatchGraceMs;
            const disconnectMsg = `⚠️ ${oldName} disconnected. Holding seat for reconnection...`;
            engine.state.statusMessage = disconnectMsg;
            engine.state.statusNotification = {
              message: disconnectMsg,
              type: 'warning',
              seat,
              reason: 'quit',
              timestamp: Date.now()
            };

            this.cancelQuickMatchAbandonTimer(roomId, seat);
            const qKey = `${roomId}:${seat}`;
            const abandonTimer = setTimeout(() => {
              this.quickMatchAbandonTimers.delete(qKey);
              const eng = this.rooms.get(roomId);
              if (!eng) return;
              const seatPlayer = eng.state.players[seat];
              if (seatPlayer && !seatPlayer.isConnected && seatPlayer.isDisconnectedGrace && eng.state.phase !== 'MATCH_OVER') {
                eng.state.phase = 'MATCH_OVER';
                const abandonMsg = `Match ended: ${oldName} did not reconnect in time.`;
                eng.state.statusMessage = abandonMsg;
                eng.state.statusNotification = {
                  message: abandonMsg,
                  type: 'warning',
                  seat,
                  reason: 'timeout',
                  timestamp: Date.now()
                };
                this.broadcastToRoom(roomId, { type: 'MATCH_STOPPED', reason: 'player_abandoned', message: abandonMsg });
                this.broadcastRoomState(roomId, eng.state);
              }
            }, this.quickMatchGraceMs);
            if (typeof abandonTimer.unref === 'function') {
              abandonTimer.unref();
            }
            this.quickMatchAbandonTimers.set(qKey, abandonTimer);

            this.broadcastRoomState(roomId, engine.state);
            if (!sockets || sockets.size === 0) {
              this.scheduleEmptyRoomCleanup(roomId);
            }
            return;
          }

          // Explicit Quit in Quick Match: end match safely for remaining players (no silent bot substitution)
          p.isDisconnectedGrace = false;
          p.graceEndsAt = undefined;
          p.sessionId = undefined;
          engine.state.phase = 'MATCH_OVER';
          const leaveMsg = `Match ended: ${oldName} left the Quick Match.`;
          engine.state.statusMessage = leaveMsg;
          engine.state.statusNotification = {
            message: leaveMsg,
            type: 'warning',
            seat,
            reason: 'quit',
            timestamp: Date.now()
          };
          this.broadcastToRoom(roomId, { type: 'MATCH_STOPPED', reason: 'player_left', message: leaveMsg });
          this.broadcastRoomState(roomId, engine.state);
          if (!sockets || sockets.size === 0) {
            this.scheduleEmptyRoomCleanup(roomId);
          }
          return;
        }

        // Transient refresh / network drop in active Private Multiplayer room:
        // preserve seat during grace period so browser reload seamlessly reclaims exact seat & cards!
        if (!explicit && client.sessionId) {
          p.isDisconnectedGrace = true;
          p.graceEndsAt = Date.now() + this.lobbyGraceMs;
          const refreshMsg = `⚠️ ${oldName} disconnected. Holding seat for reconnection...`;
          engine.state.statusMessage = refreshMsg;
          engine.state.statusNotification = {
            message: refreshMsg,
            type: 'warning',
            seat,
            reason: 'quit',
            timestamp: Date.now()
          };

          this.cancelLobbyGraceTimer(roomId, seat);
          const gKey = `${roomId}:${seat}`;
          const graceTimer = setTimeout(() => {
            this.lobbyGraceTimers.delete(gKey);
            const eng = this.rooms.get(roomId);
            if (!eng) return;
            const seatPlayer = eng.state.players[seat];
            const stillConnected = Array.from(this.clients.values()).some(c => c.roomId === roomId && c.seat === seat);
            if (stillConnected || !seatPlayer || !seatPlayer.isDisconnectedGrace) return;
            if (eng.state.phase === 'LOBBY') {
              this.finalizeLobbySeatDeparture(roomId, seat, oldName, 'timeout');
              return;
            }
            if (eng.state.phase === 'MATCH_OVER') return;

            seatPlayer.isDisconnectedGrace = false;
            seatPlayer.graceEndsAt = undefined;
            seatPlayer.isBot = true;
            const role = seat === 0 ? 'Host' : (seat === 2 ? 'Partner' : `Opponent ${seat === 1 ? 'East' : 'West'}`);
            const botName = this.getBotNameForSeat(seat);
            seatPlayer.replacedPlayerName = oldName;
            seatPlayer.name = botName;
            seatPlayer.avatar = this.getBotAvatarForSeat(seat);
            const takeoverMsg = `${oldName} (${role}) did not reconnect in time. ${botName} is taking over...`;
            eng.state.statusMessage = takeoverMsg;
            eng.state.statusNotification = {
              message: takeoverMsg,
              type: 'warning',
              seat,
              reason: 'timeout',
              timestamp: Date.now()
            };
            this.broadcastRoomState(roomId, eng.state);
            this.scheduleBotTurnIfNeeded(roomId, eng);
          }, this.lobbyGraceMs);
          if (typeof graceTimer.unref === 'function') {
            graceTimer.unref();
          }
          this.lobbyGraceTimers.set(gKey, graceTimer);

          this.broadcastRoomState(roomId, engine.state);
          if (!sockets || sockets.size === 0) {
            this.scheduleEmptyRoomCleanup(roomId);
          }
          return;
        }

        p.isBot = true;
        const role = seat === 0 ? 'Host' : (seat === 2 ? 'Partner' : `Opponent ${seat === 1 ? 'East' : 'West'}`);
        const botName = this.getBotNameForSeat(seat);
        p.replacedPlayerName = oldName;
        p.name = botName;
        p.avatar = this.getBotAvatarForSeat(seat);
        const msg = `${oldName} (${role}) has quit the match. ${botName} is taking over...`;
        engine.state.statusMessage = msg;
        engine.state.statusNotification = {
          message: msg,
          type: 'warning',
          seat,
          reason: 'quit',
          timestamp: Date.now()
        };

        // Mention in text first by broadcasting to all other players
        this.broadcastRoomState(roomId, engine.state);

        // Check if other human players are still connected in the room
        const remainingHumans = engine.state.players.filter((pl, idx) => idx !== seat && pl.isConnected && !pl.isBot);
        if (remainingHumans.length > 0) {
          const existing = this.botTimeouts.get(roomId);
          if (existing) {
            clearTimeout(existing);
            this.botTimeouts.delete(roomId);
          }

          engine.state.playerLeftPrompt = {
            seat,
            playerName: oldName,
            role,
            timestamp: Date.now()
          };

          this.broadcastRoomState(roomId, engine.state);
          this.broadcastToRoom(roomId, {
            type: 'PLAYER_LEFT_CHOICE',
            seat,
            playerName: oldName,
            role
          });
          return;
        }

        const currentActiveSeat = engine.state.phase === 'BIDDING'
          ? engine.state.biddingTurnSeat
          : engine.state.currentTurnSeat;

        if (currentActiveSeat === seat) {
          const existing = this.botTimeouts.get(roomId);
          if (existing) {
            clearTimeout(existing);
            this.botTimeouts.delete(roomId);
          }

          const takeoverTimer = setTimeout(() => {
            this.executeBotTurn(roomId, engine, seat);
          }, 3500);
          this.botTimeouts.set(roomId, takeoverTimer);
          return;
        }
      } else if (!isSolo && engine.state.phase === 'LOBBY') {
        // WAITING ROOM (LOBBY) DEPARTURE HANDLING:
        // - Explicit leave or no sessionId -> remove immediately & open seat right away
        // - Temporary disconnect (browser close/refresh/network drop) with sessionId -> 20s grace period
        if (!explicit && client.sessionId) {
          p.isDisconnectedGrace = true;
          p.graceEndsAt = Date.now() + this.lobbyGraceMs;

          const newHostSeat = this.transferHostIfNeeded(roomId, engine, seat, oldName);
          if (newHostSeat === undefined) {
            const msg = `⚠️ ${oldName} disconnected. Holding seat for ${Math.round(this.lobbyGraceMs / 1000)}s to reconnect...`;
            engine.state.statusMessage = msg;
            engine.state.statusNotification = {
              message: msg,
              type: 'warning',
              seat,
              reason: 'quit',
              timestamp: Date.now()
            };
          }

          this.cancelLobbyGraceTimer(roomId, seat);
          const gKey = `${roomId}:${seat}`;
          const graceTimer = setTimeout(() => {
            this.lobbyGraceTimers.delete(gKey);
            this.finalizeLobbySeatDeparture(roomId, seat, oldName, 'timeout');
          }, this.lobbyGraceMs);
          if (typeof graceTimer.unref === 'function') {
            graceTimer.unref();
          }
          this.lobbyGraceTimers.set(gKey, graceTimer);

          this.broadcastRoomState(roomId, engine.state);
        } else {
          this.finalizeLobbySeatDeparture(roomId, seat, oldName, 'left');
        }
      } else if (engine.state.settings.mode === 'MULTIPLAYER_ROOM' || engine.state.settings.mode === 'QUICK_MATCH') {
        p.isBot = true;
        p.isDisconnectedGrace = false;
        p.graceEndsAt = undefined;
        p.sessionId = undefined;
        p.name = this.getBotNameForSeat(seat);
        p.avatar = this.getBotAvatarForSeat(seat);
        this.broadcastRoomState(roomId, engine.state);
        this.scheduleBotTurnIfNeeded(roomId, engine);
      } else {
        this.broadcastRoomState(roomId, engine.state);
        this.scheduleBotTurnIfNeeded(roomId, engine);
      }
    }

    // Empty room cleanup handling:
    // - Solo rooms: preserve 45s on refresh if sessionId exists
    // - Multiplayer rooms: automatically close & clean up empty room after 60s
    if (!sockets || sockets.size === 0) {
      if (isSolo) {
        const timeout = this.botTimeouts.get(roomId);
        if (timeout) {
          clearTimeout(timeout);
          this.botTimeouts.delete(roomId);
        }
        if (client.sessionId) {
          this.scheduleEmptyRoomCleanup(roomId, 45_000);
        } else {
          this.destroyRoom(roomId);
        }
      } else {
        this.publicRoomMeta.delete(roomId);
        this.scheduleEmptyRoomCleanup(roomId);
      }
    }
  }

  public getClient(ws: WebSocket): ConnectedClient | undefined {
    return this.clients.get(this.getWsKey(ws));
  }

  private getWsKey(ws: any): string {
    if (!ws._wsKey) {
      ws._wsKey = ws._socket ? `${ws._socket.remoteAddress}:${ws._socket.remotePort}` : `ws_${Date.now()}_${Math.random()}`;
    }
    return ws._wsKey;
  }

  /**
   * Checks if current turn belongs to a bot and schedules automated bot action
   */
  public scheduleBotTurnIfNeeded(roomId: string, engine: GameEngine): void {
    // Clear any pending timeout for this room
    const existing = this.botTimeouts.get(roomId);
    if (existing) {
      clearTimeout(existing);
      this.botTimeouts.delete(roomId);
    }

    const state = engine.state;
    if (state.phase === 'MATCH_OVER' || state.phase === 'LOBBY') {
      return;
    }

    // Wait for player to click "Start Bidding" before starting bot turns or 30s timeouts
    if (state.phase === 'BIDDING' && state.biddingStarted === false && state.bidsHistory.length === 0) {
      return;
    }

    const currentSeat = state.phase === 'BIDDING'
      ? state.biddingTurnSeat
      : (state.phase === 'DOUBLE_CHALLENGE'
        ? (state.doubleTurnSeat ?? state.currentTurnSeat)
        : state.currentTurnSeat);
    const player = state.players[currentSeat];

    if (!player || !player.isBot) {
      // On a human player's final turn (1 remaining card in PLAYING phase), the client auto-discards smoothly
      // after ~450ms; schedule a server-side fallback (1800ms) so the final turn never stalls even on brief lag.
      if (player && state.phase === 'PLAYING' && player.hand.length === 1) {
        const finalCardId = player.hand[0].id;
        const expectedRound = state.roundNumber;
        const expectedTrick = state.currentTrick.trickNumber;
        const fallbackTimer = setTimeout(() => {
          const liveState = engine.state;
          if (
            liveState.phase === 'PLAYING' &&
            liveState.roundNumber === expectedRound &&
            liveState.currentTrick.trickNumber === expectedTrick &&
            liveState.currentTurnSeat === currentSeat &&
            liveState.players[currentSeat]?.hand.length === 1 &&
            liveState.players[currentSeat].hand[0].id === finalCardId
          ) {
            engine.playCard(currentSeat, finalCardId, false);
          }
        }, 1800);
        this.botTimeouts.set(roomId, fallbackTimer);
      }
      return;
    }

    // Bot's turn! Paced clearly so players can follow every bid, trump pick, and card play
    let delay = 1400;
    if (state.phase === 'BIDDING') {
      delay = 2800;
    } else if (state.phase === 'DOUBLE_CHALLENGE') {
      delay = 1100;
    } else if (state.phase === 'TRUMP_SELECTION') {
      delay = 2600;
    } else if (state.phase === 'PLAYING' && player.hand.length === 1) {
      // Final turn auto-discard: brisk, smooth visible play
      delay = 850;
    }

    const timer = setTimeout(() => {
      this.executeBotTurn(roomId, engine, currentSeat);
    }, delay);

    this.botTimeouts.set(roomId, timer);
  }

  /**
   * User clicked 'Okay / Next' during bot bidding turn
   */
  public proceedBidding(roomId: string): void {
    const engine = this.rooms.get(roomId);
    if (!engine) return;
    if (engine.state.phase !== 'BIDDING') return;

    // Clear existing timer
    const existing = this.botTimeouts.get(roomId);
    if (existing) {
      clearTimeout(existing);
      this.botTimeouts.delete(roomId);
    }

    const currentSeat = engine.state.biddingTurnSeat;
    const player = engine.state.players[currentSeat];
    if (player && player.isBot) {
      this.executeBotTurn(roomId, engine, currentSeat);
    }
  }

  /**
   * Player clicked "Start Bidding" on the table centerpiece
   * Only host can start bidding / game!
   */
  public startBidding(roomId: string, seat?: PlayerSeat): void {
    const engine = this.rooms.get(roomId);
    if (!engine) return;
    if (engine.state.phase !== 'BIDDING') return;

    // Only host (seat 0 or state.hostSeat) can start the game / bidding
    const hostSeat = engine.state.hostSeat ?? 0;
    if (seat !== undefined && seat !== hostSeat) {
      console.warn(`[startBidding] Non-host player at seat ${seat} attempted to start bidding in room ${roomId}`);
      return;
    }

    engine.state.biddingStarted = true;
    this.broadcastRoomState(roomId, engine.state);
    this.scheduleBotTurnIfNeeded(roomId, engine);
  }

  /**
   * Handle decision when a player leaves: continue with bot or stop game
   */
  public handlePlayerLeftDecision(roomId: string, seat: PlayerSeat, choice: 'continue' | 'stop'): void {
    const engine = this.rooms.get(roomId);
    if (!engine) return;

    const p = engine.state.players[seat];
    const oldName = (engine.state.playerLeftPrompt && engine.state.playerLeftPrompt.playerName) || p?.replacedPlayerName || p?.name || 'Player';
    delete engine.state.playerLeftPrompt;

    if (choice === 'continue') {
      if (p) {
        p.isBot = true;
        const botName = this.getBotNameForSeat(seat);
        p.name = botName;
        p.avatar = this.getBotAvatarForSeat(seat);
        const msg = `Continuing with ${botName} replacing ${oldName}.`;
        engine.state.statusMessage = msg;
        engine.state.statusNotification = {
          message: msg,
          type: 'info',
          seat,
          timestamp: Date.now()
        };
      }
      this.broadcastRoomState(roomId, engine.state);
      this.scheduleBotTurnIfNeeded(roomId, engine);
    } else {
      // User chose to stop the game
      engine.state.phase = 'MATCH_OVER';
      const msg = `Game stopped: ${oldName} left the table.`;
      engine.state.statusMessage = msg;
      engine.state.statusNotification = {
        message: msg,
        type: 'warning',
        seat,
        timestamp: Date.now()
      };
      this.broadcastToRoom(roomId, { type: 'MATCH_STOPPED', reason: 'player_left', message: msg });
      this.broadcastRoomState(roomId, engine.state);
    }
  }

  /**
   * User clicked 'OK / Continue' during the bidding outcome review window
   */
  public proceedTrumpSelection(roomId: string): void {
    const engine = this.rooms.get(roomId);
    if (!engine) return;
    if (engine.state.phase !== 'TRUMP_SELECTION') return;

    // Clear existing 10s timer
    const existing = this.botTimeouts.get(roomId);
    if (existing) {
      clearTimeout(existing);
      this.botTimeouts.delete(roomId);
    }

    const currentSeat = engine.state.currentTurnSeat;
    const player = engine.state.players[currentSeat];
    if (player && player.isBot) {
      this.executeBotTurn(roomId, engine, currentSeat);
    }
  }

  /**
   * Host starts the multiplayer match from the room lobby
   */
  public startMatch(roomId: string, seat: PlayerSeat): void {
    const engine = this.rooms.get(roomId);
    if (!engine) return;
    if (engine.state.phase !== 'LOBBY') return;

    // Only host (seat 0 or state.hostSeat) can start the match
    const hostSeat = engine.state.hostSeat ?? 0;
    if (seat !== hostSeat) {
      console.warn(`[startMatch] Non-host player at seat ${seat} attempted to start match in room ${roomId}`);
      return;
    }

    // Identify actively connected human seats; clear any pending grace timers and fill open/departed seats with bots
    const clientsInRoom = Array.from(this.clients.values()).filter(c => c.roomId === roomId);
    for (let s = 0; s < 4; s++) {
      this.cancelLobbyGraceTimer(roomId, s as PlayerSeat);
      const isOccupied = clientsInRoom.some(c => c.seat === s);
      if (!isOccupied) {
        engine.state.players[s].isBot = true;
        engine.state.players[s].isConnected = true;
        engine.state.players[s].isDisconnectedGrace = false;
        engine.state.players[s].graceEndsAt = undefined;
        engine.state.players[s].sessionId = undefined;
        engine.state.players[s].name = this.getBotNameForSeat(s as PlayerSeat);
        engine.state.players[s].avatar = this.getBotAvatarForSeat(s as PlayerSeat);
      }
    }

    engine.startNewRound();
    this.publicRoomMeta.delete(roomId);
    this.broadcastRoomState(roomId, engine.state);
    this.scheduleBotTurnIfNeeded(roomId, engine);
  }

  /**
   * Compute and send a playing hint strictly to the requesting player
   */
  public sendHintToClient(ws: WebSocket): void {
    const client = this.getClient(ws);
    if (!client) return;
    const engine = this.rooms.get(client.roomId);
    if (!engine) return;
    const hint = BotAI.getHint(client.seat, engine.state);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'HINT_RESULT', hint }));
    }
  }

  /**
   * Executes the bot action based on game phase
   */
  private executeBotTurn(roomId: string, engine: GameEngine, seat: PlayerSeat): void {
    const state = engine.state;
    const currentActiveSeat = state.phase === 'BIDDING'
      ? state.biddingTurnSeat
      : (state.phase === 'DOUBLE_CHALLENGE'
        ? (state.doubleTurnSeat ?? state.currentTurnSeat)
        : state.currentTurnSeat);
    if (currentActiveSeat !== seat) return;

    if (state.phase === 'BIDDING') {
      const decision = BotAI.decideBid(seat, state, state.settings.difficulty);
      engine.submitBid(seat, decision.isPass, decision.amount);
    } else if (state.phase === 'DOUBLE_CHALLENGE') {
      const doubleAction = BotAI.decideDoubleAction(seat, state, state.settings.difficulty);
      if (doubleAction === 'DOUBLE') {
        engine.callDouble(seat);
      } else if (doubleAction === 'DOUBLE_TO_DOUBLE') {
        engine.callRedouble(seat);
      } else {
        engine.respondDoublePass(seat);
      }
    } else if (state.phase === 'TRUMP_SELECTION') {
      const player = state.players[seat];
      const decision = BotAI.selectTrump(player.hand, state.settings.difficulty);
      engine.selectTrump(seat, decision.trumpSuit, decision.trumpCard.id);
    } else if (state.phase === 'PLAYING') {
      const decision = BotAI.decideCardPlay(seat, state, state.settings.difficulty);
      engine.playCard(seat, decision.card.id, decision.revealTrump);
    } else if (state.phase === 'ROUND_RESOLVE') {
      // If room has human players, let them see who won, celebrate rewards, and click 'Start Next Round'
      const hasHuman = state.players.some(p => !p.isBot);
      if (!hasHuman) {
        setTimeout(() => {
          engine.startNewRound();
        }, 3000);
      }
    }
  }

  public getBotNameForSeat(seat: PlayerSeat): string {
    switch (seat) {
      case 0: return 'Blaze';
      case 1: return 'Ace';
      case 2: return 'Maverick';
      case 3: return 'Shadow';
      default: return 'Ace';
    }
  }

  public getBotAvatarForSeat(seat: PlayerSeat): string {
    switch (seat) {
      case 0: return '🎯';
      case 1: return '🦅';
      case 2: return '🛡️';
      case 3: return '🦊';
      default: return '🦅';
    }
  }
}

