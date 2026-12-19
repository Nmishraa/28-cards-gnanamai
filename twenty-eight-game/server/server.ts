import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { RoomManager } from './room-manager.js';
import { PlayerSeat, Suit, PlayerStatsRecord } from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.PORT || '3002', 10);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

// Trust first reverse proxy (Nginx) so req.ip & X-Forwarded-Proto are accurate
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ── 1. HTTPS Enforcement (application-level defense-in-depth behind Nginx TLS) ──
app.use((req, res, next) => {
  const host = (req.headers.host || '').split(':')[0].toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (!isLocalHost && forwardedProto === 'http') {
    return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
  }
  return next();
});

// ── 2. All Six Recommended HTTP Security Headers via Express Helmet + Permissions-Policy ──
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          'https://www.googletagmanager.com',
          'https://www.google-analytics.com'
        ],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://28count.gnanamai.com',
          'https://28cards.gnanamai.com',
          'https://www.google-analytics.com',
          'https://www.googletagmanager.com'
        ],
        fontSrc: ["'self'", 'data:'],
        mediaSrc: [
          "'self'",
          'blob:',
          'https://28count.gnanamai.com',
          'https://28cards.gnanamai.com'
        ],
        connectSrc: [
          "'self'",
          'https://28count.gnanamai.com',
          'https://28cards.gnanamai.com',
          'wss://28count.gnanamai.com',
          'wss://28cards.gnanamai.com',
          'https://localhost',
          'capacitor://localhost',
          'ionic://localhost',
          'https://www.google-analytics.com',
          'https://*.google-analytics.com',
          'https://*.analytics.google.com',
          'https://www.googletagmanager.com',
          ...(IS_PRODUCTION ? [] : ['ws://localhost:*', 'http://localhost:*', 'ws://127.0.0.1:*', 'http://127.0.0.1:*'])
        ],
        workerSrc: ["'self'", 'blob:'],
        manifestSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: []
      }
    },
    hsts: {
      maxAge: 31536000, // 1 year
      includeSubDomains: true,
      preload: true
    },
    xContentTypeOptions: true, // X-Content-Type-Options: nosniff
    frameguard: { action: 'deny' }, // X-Frame-Options: DENY
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);

// 6th recommended header: Permissions-Policy (restricts sensitive browser/device APIs)
app.use((req, res, next) => {
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=()'
  );
  return next();
});

// ── 3. Strict CORS Configuration (Web + Capacitor Android https://localhost + Capacitor iOS capacitor://localhost) ──
const ALLOWED_ORIGINS = new Set<string>([
  'https://28count.gnanamai.com',
  'https://28cards.gnanamai.com',
  'https://localhost',       // Capacitor Android default scheme
  'capacitor://localhost',   // Capacitor iOS default scheme
  'ionic://localhost',       // Capacitor/Ionic legacy iOS scheme
  ...(IS_PRODUCTION
    ? []
    : [
      'http://localhost',
      'http://localhost:3001',
      'http://localhost:3002',
      'http://localhost:5173',
      'http://127.0.0.1:3001',
      'http://127.0.0.1:3002'
    ])
]);

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  // Allow CrazyGames & itch.io HTML5 iframe origins
  if (/^https:\/\/(?:[a-z0-9-]+\.)*(?:crazygames\.(?:com|dev|io|fr|es|de|nl|jp|co\.[a-z]{2})|crazygamesusercontent\.com|1001juegos\.com|itch\.zone|itch\.io|ssl\.hwcdn\.net)$/i.test(origin)) {
    return true;
  }
  return false;
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    if (isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
    } else if (req.method === 'OPTIONS') {
      return res.status(403).json({ error: 'Origin not allowed' });
    }
  } else if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

// Tight JSON payload size limit
app.use(express.json({ limit: '16kb' }));

// ── 4. API Rate Limiting ──
const apiGeneralLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health',
  message: { error: 'Too many requests. Please slow down and try again shortly.' }
});

const statsRecordLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded for stats updates.' }
});

const dailyRewardLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded for daily reward claims.' }
});

const createRoomLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many rooms created. Please wait a minute.' }
});

app.use('/api', apiGeneralLimiter);

// ── 5. Input Validation & Sanitization Helpers ──
const ALLOWED_AVATARS = new Set(['🤠', '👑', '🥷', '🦸', '🧙', '🐯', '🦁', '💎', '🦅', '🎯', '🎩', '🦊', '🤖', '🛡️', '👤', '🃏']);
const VALID_SUITS = new Set<Suit>(['SPADES', 'HEARTS', 'CLUBS', 'DIAMONDS']);
const VALID_DIFFICULTIES = new Set(['easy', 'medium', 'hard']);

function sanitizePlayerId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim();
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(cleaned)) return null;
  return cleaned;
}

function sanitizeDisplayName(raw: unknown, fallback = 'Player'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/<[^>]*>/g, '')
    .replace(/[<>'"`\\]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || fallback;
}

function sanitizeAvatar(raw: unknown, fallback = '🤠'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (ALLOWED_AVATARS.has(trimmed)) return trimmed;
  return fallback;
}

function sanitizeRoomId(raw: unknown, fallback = 'SOLO_ROOM'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return cleaned || fallback;
}

function sanitizeChatText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, 120);
}

function sanitizeEmoji(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.replace(/<[^>]*>/g, '').replace(/[<>'"`\\]/g, '').trim().slice(0, 8);
  return cleaned || undefined;
}

// Robust static dist path resolution across local and production deployment
const candidatePaths = [
  path.resolve(__dirname, '../dist'),
  path.resolve(__dirname, '../client/dist'),
  path.resolve(process.cwd(), 'dist'),
  path.resolve(process.cwd(), 'twenty-eight-game/client/dist'),
  path.resolve(__dirname, '../../dist')
];

const clientDistPath = candidatePaths.find(p => fs.existsSync(path.join(p, 'index.html'))) || candidatePaths[0];
console.log(`[28 Card Game] Serving client assets from: ${clientDistPath}`);

// SEO Canonical URL enforcement: 301 permanent redirect for trailing slashes & .html aliases -> no-trailing-slash canonical URLs
const htmlAliasRoutes = new Set([
  '/rules.html',
  '/how-to-play.html',
  '/strategy.html',
  '/28-vs-29-card-game.html',
  '/bidding-guide.html',
  '/calculator.html',
  '/faq.html',
  '/multiplayer.html',
  '/about.html',
  '/privacy.html',
  '/terms.html',
]);

app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api') || req.path.startsWith('/ws')) {
    return next();
  }

  const query = req.url.slice(req.path.length);

  // 1. Strip trailing slashes (e.g., /rules/ -> 301 -> /rules)
  if (req.path.length > 1 && req.path.endsWith('/')) {
    const cleanPath = req.path.replace(/\/+$/, '') || '/';
    return res.redirect(301, `${cleanPath}${query}`);
  }

  // 2. Canonicalize /index.html -> / and /rules.html -> /rules
  const lowerPath = req.path.toLowerCase();
  if (lowerPath === '/index.html') {
    return res.redirect(301, `/${query}`);
  }
  if (htmlAliasRoutes.has(lowerPath)) {
    return res.redirect(301, `${lowerPath.replace(/\.html$/, '')}${query}`);
  }

  return next();
});

app.use(express.static(clientDistPath, {
  redirect: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  }
}));

// ── Real Persistent Player Stats, Achievements, Daily Rewards & Global Leaderboard ──
const STATS_DATA_DIR = path.resolve(process.cwd(), 'twenty-eight-game/data');
const STATS_FILE_PATH = path.join(STATS_DATA_DIR, 'player-stats.json');

const DAILY_REWARD_SCHEDULE = [100, 150, 200, 300, 400, 500, 1000];

const STARTER_BENCHMARK_LEADERS = [
  { name: 'SultanOf28', avatar: '👑', gamesPlayed: 182, gamesWon: 142, bestStreak: 9, points: 2840 },
  { name: 'TrumpMaster_Raj', avatar: '🥷', gamesPlayed: 164, gamesWon: 118, bestStreak: 7, points: 2360 },
  { name: 'JackSeeker99', avatar: '🧙', gamesPlayed: 138, gamesWon: 95, bestStreak: 6, points: 1900 },
  { name: 'KolkataAce', avatar: '🦁', gamesPlayed: 126, gamesWon: 82, bestStreak: 5, points: 1640 },
];

const playerStatsStore: Map<string, PlayerStatsRecord> = new Map();

function loadStatsFromDisk(): void {
  try {
    if (fs.existsSync(STATS_FILE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STATS_FILE_PATH, 'utf-8'));
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          playerStatsStore.set(k, v as PlayerStatsRecord);
        }
      }
    }
  } catch (err) {
    console.warn('[Stats Store] Could not read persisted stats, starting clean:', err);
  }
}

const MAX_PROFILES = 10000;

function saveStatsToDisk(): void {
  try {
    if (!fs.existsSync(STATS_DATA_DIR)) {
      fs.mkdirSync(STATS_DATA_DIR, { recursive: true, mode: 0o700 });
    }
    const obj: Record<string, PlayerStatsRecord> = {};
    for (const [k, v] of playerStatsStore.entries()) {
      obj[k] = v;
    }
    const tmpPath = `${STATS_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmpPath, STATS_FILE_PATH);
  } catch (err) {
    console.warn('[Stats Store] Could not write persisted stats:', err);
  }
}

loadStatsFromDisk();

function buildDefaultProfile(safeId: string, name?: string, avatar?: string): PlayerStatsRecord {
  return {
    playerId: safeId,
    name: sanitizeDisplayName(name, 'Player'),
    avatar: sanitizeAvatar(avatar, '🤠'),
    gamesPlayed: 0,
    gamesWon: 0,
    gamesLost: 0,
    roundsWon: 0,
    tricksWon: 0,
    currentStreak: 0,
    bestStreak: 0,
    highestBidWon: 0,
    tournamentsWon: 0,
    points: 0,
    coins: 1000,
    achievements: [],
    dailyRewardDay: 0,
    lastDailyClaimDate: '',
    recentOpponents: [],
    updatedAt: Date.now()
  };
}

function getOrCreateProfile(playerId: string, name?: string, avatar?: string): PlayerStatsRecord {
  const safeId = sanitizePlayerId(playerId) || 'guest';
  let rec = playerStatsStore.get(safeId);
  if (!rec) {
    if (playerStatsStore.size >= MAX_PROFILES) {
      // Evict oldest inactive profile to bound memory & disk usage
      let oldestKey: string | null = null;
      let oldestTs = Infinity;
      for (const [k, v] of playerStatsStore.entries()) {
        if ((v.updatedAt || 0) < oldestTs) {
          oldestTs = v.updatedAt || 0;
          oldestKey = k;
        }
      }
      if (oldestKey) playerStatsStore.delete(oldestKey);
    }
    rec = buildDefaultProfile(safeId, name, avatar);
    playerStatsStore.set(safeId, rec);
  } else {
    if (name && typeof name === 'string' && name.trim()) {
      rec.name = sanitizeDisplayName(name, rec.name);
    }
    if (avatar && typeof avatar === 'string') {
      rec.avatar = sanitizeAvatar(avatar, rec.avatar);
    }
  }
  return rec;
}

function evaluateAchievements(rec: PlayerStatsRecord, meta?: { difficulty?: string; wonHard?: boolean; bid28?: boolean }): string[] {
  const newlyUnlocked: string[] = [];
  const unlock = (id: string) => {
    if (!rec.achievements.includes(id)) {
      rec.achievements.push(id);
      newlyUnlocked.push(id);
    }
  };
  if (rec.gamesWon >= 1) unlock('first_win');
  if (rec.roundsWon >= 5) unlock('round_veteran');
  if (rec.highestBidWon >= 20) unlock('high_bidder');
  if (rec.highestBidWon >= 28 || meta?.bid28) unlock('perfect_28');
  if (rec.currentStreak >= 3 || rec.bestStreak >= 3) unlock('hot_streak_3');
  if (rec.tricksWon >= 25) unlock('trick_collector');
  if (meta?.wonHard) unlock('hard_ai_slayer');
  if (rec.tournamentsWon >= 1) unlock('tournament_champ');
  return newlyUnlocked;
}

// Health endpoint
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    game: '28 Cards-Gnanamai',
    version: '2.0.0',
    port
  });
});

// Public matchmaking rooms endpoint (live real rooms only)
app.get('/api/public-rooms', (req, res) => {
  res.json(roomManager.listPublicRooms());
});

// Global Leaderboard endpoint (live recorded players + benchmark table)
app.get('/api/leaderboard', (req, res) => {
  const realEntries = Array.from(playerStatsStore.values())
    .filter(p => p.gamesPlayed > 0 || p.points > 0)
    .map(p => ({
      playerId: p.playerId,
      name: p.name,
      avatar: p.avatar,
      winRate: p.gamesPlayed > 0 ? `${Math.round((p.gamesWon / p.gamesPlayed) * 100)}%` : '0%',
      gamesWon: p.gamesWon,
      gamesPlayed: p.gamesPlayed,
      bestStreak: p.bestStreak,
      points: p.points,
      isReal: true
    }));

  const existingNames = new Set(realEntries.map(e => e.name.toLowerCase()));
  const combined = [
    ...realEntries,
    ...STARTER_BENCHMARK_LEADERS
      .filter(b => !existingNames.has(b.name.toLowerCase()))
      .map(b => ({
        playerId: `bench_${b.name}`,
        name: b.name,
        avatar: b.avatar,
        winRate: `${Math.round((b.gamesWon / b.gamesPlayed) * 100)}%`,
        gamesWon: b.gamesWon,
        gamesPlayed: b.gamesPlayed,
        bestStreak: b.bestStreak,
        points: b.points,
        isReal: false
      }))
  ]
    .sort((a, b) => b.points - a.points || b.gamesWon - a.gamesWon)
    .slice(0, 20)
    .map((entry, idx) => ({ rank: idx + 1, ...entry }));

  res.json(combined);
});

// Player profile endpoint (read-only for unknown IDs to prevent unbounded state creation)
app.get('/api/profile/:playerId', (req, res) => {
  const safeId = sanitizePlayerId(req.params.playerId);
  if (!safeId) {
    return res.status(400).json({ error: 'Invalid playerId format' });
  }
  const existing = playerStatsStore.get(safeId);
  if (existing) {
    return res.json(existing);
  }
  return res.json(
    buildDefaultProfile(
      safeId,
      typeof req.query.name === 'string' ? req.query.name : undefined,
      typeof req.query.avatar === 'string' ? req.query.avatar : undefined
    )
  );
});

// Record completed round / match stats & unlock achievements
app.post('/api/stats/record', statsRecordLimiter, (req, res) => {
  const {
    playerId,
    name,
    avatar,
    matchCompleted,
    matchWon,
    roundWon,
    bidWonAmount,
    tricksWonDelta,
    coinsDelta,
    difficulty,
    tournamentWon,
    opponents
  } = req.body || {};

  const safePlayerId = sanitizePlayerId(playerId);
  if (!safePlayerId) {
    return res.status(400).json({ error: 'Valid playerId required' });
  }

  const safeDifficulty = typeof difficulty === 'string' && VALID_DIFFICULTIES.has(difficulty) ? difficulty : 'medium';
  const rec = getOrCreateProfile(safePlayerId, name, avatar);
  if (roundWon === true) {
    rec.roundsWon += 1;
    rec.points += 35;
  }
  if (typeof tricksWonDelta === 'number' && Number.isFinite(tricksWonDelta) && tricksWonDelta > 0) {
    const safeTricks = Math.min(8, Math.floor(tricksWonDelta));
    rec.tricksWon += safeTricks;
    rec.points += safeTricks * 5;
  }
  if (typeof bidWonAmount === 'number' && Number.isFinite(bidWonAmount) && bidWonAmount >= 16 && bidWonAmount <= 28 && bidWonAmount > rec.highestBidWon) {
    rec.highestBidWon = Math.floor(bidWonAmount);
  }
  if (matchCompleted === true) {
    rec.gamesPlayed += 1;
    if (matchWon === true) {
      rec.gamesWon += 1;
      rec.currentStreak += 1;
      rec.bestStreak = Math.max(rec.bestStreak, rec.currentStreak);
      rec.points += safeDifficulty === 'hard' ? 180 : (safeDifficulty === 'medium' ? 120 : 80);
    } else {
      rec.gamesLost += 1;
      rec.currentStreak = 0;
      rec.points += 20;
    }
  }
  if (tournamentWon === true) {
    rec.tournamentsWon += 1;
    rec.points += 400;
  }
  if (typeof coinsDelta === 'number' && Number.isFinite(coinsDelta) && coinsDelta > 0) {
    rec.coins += Math.min(500, Math.floor(coinsDelta));
  }
  if (Array.isArray(opponents) && opponents.length > 0) {
    const nowTs = Date.now();
    for (const opp of opponents.slice(0, 6)) {
      if (!opp || typeof opp !== 'object' || !opp.name) continue;
      const safeOppName = sanitizeDisplayName(opp.name, '');
      if (!safeOppName) continue;
      const safeOppAvatar = sanitizeAvatar(opp.avatar, '👤');
      rec.recentOpponents = rec.recentOpponents.filter(o => o.name !== safeOppName);
      rec.recentOpponents.unshift({ name: safeOppName, avatar: safeOppAvatar, lastPlayed: nowTs });
    }
    rec.recentOpponents = rec.recentOpponents.slice(0, 8);
  }

  const newlyUnlocked = evaluateAchievements(rec, {
    difficulty: safeDifficulty,
    wonHard: Boolean(matchCompleted && matchWon && safeDifficulty === 'hard'),
    bid28: Boolean(typeof bidWonAmount === 'number' && bidWonAmount >= 28)
  });
  rec.updatedAt = Date.now();
  saveStatsToDisk();

  return res.json({ profile: rec, newlyUnlocked });
});

// Claim daily reward (once per UTC calendar day, 7-day escalating cycle)
app.post('/api/daily-reward', dailyRewardLimiter, (req, res) => {
  const { playerId, name, avatar } = req.body || {};
  const safePlayerId = sanitizePlayerId(playerId);
  if (!safePlayerId) {
    return res.status(400).json({ error: 'Valid playerId required' });
  }
  const rec = getOrCreateProfile(safePlayerId, name, avatar);
  const today = new Date().toISOString().slice(0, 10);
  if (rec.lastDailyClaimDate === today) {
    return res.json({ alreadyClaimed: true, rewardCoins: 0, day: rec.dailyRewardDay, profile: rec });
  }

  // Check if yesterday was claimed to keep streak, otherwise reset to Day 1
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const nextDay = rec.lastDailyClaimDate === yesterday ? (rec.dailyRewardDay % 7) + 1 : 1;
  const rewardCoins = DAILY_REWARD_SCHEDULE[nextDay - 1] || 100;

  rec.dailyRewardDay = nextDay;
  rec.lastDailyClaimDate = today;
  rec.coins += rewardCoins;
  rec.points += 25;
  rec.updatedAt = Date.now();
  saveStatsToDisk();

  return res.json({ alreadyClaimed: false, rewardCoins, day: nextDay, profile: rec });
});

// Room creation endpoint
app.post('/api/create-room', createRoomLimiter, (req, res) => {
  const rawMode = req.body?.mode;
  const rawDiff = req.body?.difficulty;
  const mode = rawMode === 'SINGLE_PLAYER' ? 'SINGLE_PLAYER' : 'MULTIPLAYER_ROOM';
  const difficulty = (typeof rawDiff === 'string' && VALID_DIFFICULTIES.has(rawDiff) ? rawDiff : 'medium') as 'easy' | 'medium' | 'hard';
  const roomId = roomManager.allocateFreshRoomId('28');
  roomManager.getOrCreateRoom(roomId, mode, difficulty);
  res.json({ roomId });
});

// Presence departure beacon endpoint (called on browser tab close, refresh, or navigation away)
app.post('/api/rooms/leave', express.text({ type: '*/*', limit: '4kb' }), (req, res) => {
  try {
    const payload = typeof req.body === 'string' && req.body.trim()
      ? JSON.parse(req.body)
      : (req.body || {});
    const safeRoomId = sanitizeRoomId(payload.roomId, '');
    const safeSessionId = sanitizePlayerId(payload.sessionId);
    const explicit = payload.explicit === true;
    if (safeRoomId && safeSessionId) {
      roomManager.handleBeaconLeave(safeRoomId, safeSessionId, explicit);
    }
  } catch { /* ignore malformed beacon */ }
  res.status(204).end();
});

// Dedicated SEO Routes for 28 Cards-Gnanamai
const sendHtml = (file: string) => (req: express.Request, res: express.Response) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  const filePath = path.resolve(clientDistPath, file);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.sendFile(path.resolve(clientDistPath, 'index.html'));
  }
};

app.get('/rules', sendHtml('rules.html'));
app.get('/how-to-play', sendHtml('how-to-play.html'));
app.get('/strategy', sendHtml('strategy.html'));
app.get('/28-vs-29-card-game', sendHtml('28-vs-29-card-game.html'));
app.get('/bidding-guide', sendHtml('bidding-guide.html'));
app.get('/calculator', sendHtml('calculator.html'));
app.get('/faq', sendHtml('faq.html'));
app.get('/multiplayer', sendHtml('multiplayer.html'));
app.get('/about', sendHtml('about.html'));
app.get('/privacy', sendHtml('privacy.html'));
app.get('/terms', sendHtml('terms.html'));

// Fallback to index.html for SPA routing
app.get('*', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.resolve(clientDistPath, 'index.html'));
});

const server = createServer(app);
const wss = new WebSocketServer({
  server,
  path: '/ws',
  maxPayload: 16 * 1024, // 16 KB max per WS frame
  verifyClient: (info, done) => {
    const origin = info.origin || info.req.headers.origin;
    if (isAllowedOrigin(origin)) {
      return done(true);
    }
    console.warn(`[WS Security] Rejected connection from untrusted origin: ${origin}`);
    return done(false, 403, 'Origin not allowed');
  }
});
const roomManager = new RoomManager();

// Per-socket sliding-window WS message rate limiter (max 40 msgs / 5 seconds)
const wsRateWindows = new WeakMap<WebSocket, { count: number; windowStart: number }>();

wss.on('connection', (ws: WebSocket) => {
  wsRateWindows.set(ws, { count: 0, windowStart: Date.now() });
  roomManager.touchHeartbeat(ws);

  ws.on('pong', () => {
    roomManager.touchHeartbeat(ws);
  });

  ws.on('message', (data: Buffer | string) => {
    roomManager.touchHeartbeat(ws);
    const now = Date.now();
    const bucket = wsRateWindows.get(ws) || { count: 0, windowStart: now };
    if (now - bucket.windowStart > 5000) {
      bucket.count = 0;
      bucket.windowStart = now;
    }
    bucket.count += 1;
    wsRateWindows.set(ws, bucket);
    if (bucket.count > 60) {
      ws.close(1008, 'Rate limit exceeded');
      return;
    }
    if (bucket.count > 40) {
      return;
    }

    try {
      const msg = JSON.parse(data.toString());
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }
      handleClientMessage(ws, msg);
    } catch (err) {
      console.error('[WS Error] Malformed message:', err);
    }
  });

  ws.on('close', () => {
    roomManager.handleSocketDisconnect(ws);
  });
});

function handleClientMessage(ws: WebSocket, msg: any): void {
  switch (msg.type) {
    case 'JOIN_ROOM': {
      const safeRoomId = sanitizeRoomId(msg.roomId, 'SOLO_ROOM');
      const safeName = sanitizeDisplayName(msg.playerName, 'You (South)');
      const safeAvatar = sanitizeAvatar(msg.avatar, '🤠');
      const safeSeat = typeof msg.seat === 'number' && Number.isInteger(msg.seat) && msg.seat >= 0 && msg.seat <= 3
        ? (msg.seat as PlayerSeat)
        : undefined;
      const safeDiff = typeof msg.difficulty === 'string' && VALID_DIFFICULTIES.has(msg.difficulty)
        ? (msg.difficulty as 'easy' | 'medium' | 'hard')
        : 'medium';
      const safeSessionId = sanitizePlayerId(msg.sessionId) || undefined;
      const safeTournamentStage = msg.tournamentStage === 1 || msg.tournamentStage === 2 || msg.tournamentStage === 3
        ? msg.tournamentStage
        : undefined;
      roomManager.handleJoinRoom(ws, safeRoomId, safeName, safeSeat, safeAvatar, Boolean(msg.startFresh), {
        sessionId: safeSessionId,
        difficulty: safeDiff,
        isPracticeMode: Boolean(msg.isPracticeMode),
        isTournament: Boolean(msg.isTournament),
        tournamentStage: safeTournamentStage,
        isPublicMatch: Boolean(msg.isPublicMatch),
        createRoom: Boolean(msg.createRoom)
      });
      break;
    }

    case 'APPROVE_JOIN': {
      const requestId = typeof msg.requestId === 'string' ? msg.requestId.trim() : '';
      if (!requestId) return;
      roomManager.respondToJoinRequest(ws, requestId, 'accept');
      break;
    }

    case 'DECLINE_JOIN': {
      const requestId = typeof msg.requestId === 'string' ? msg.requestId.trim() : '';
      if (!requestId) return;
      roomManager.respondToJoinRequest(ws, requestId, 'decline');
      break;
    }

    case 'JOIN_PUBLIC_MATCH':
    case 'JOIN_MATCHMAKING': {
      const safeName = sanitizeDisplayName(msg.playerName, 'Player');
      const safeAvatar = sanitizeAvatar(msg.avatar, '🤠');
      const safeSessionId = sanitizePlayerId(msg.sessionId) || undefined;
      roomManager.joinMatchmakingQueue(ws, {
        sessionId: safeSessionId,
        playerName: safeName,
        avatar: safeAvatar
      });
      break;
    }

    case 'LEAVE_MATCHMAKING':
    case 'CANCEL_MATCHMAKING': {
      roomManager.leaveMatchmakingQueue(ws, true);
      break;
    }

    case 'REQUEST_HINT': {
      roomManager.sendHintToClient(ws);
      break;
    }

    case 'PING': {
      roomManager.touchHeartbeat(ws);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'PONG', ts: Date.now() }));
      }
      break;
    }

    case 'LEAVE_ROOM': {
      const explicit = msg.explicit !== false;
      roomManager.removeClient(ws, { explicit });
      break;
    }

    case 'BID': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      engine.state.players[client.seat].isBot = false;
      const { isPass, amount } = msg;
      const parsedAmount = amount !== undefined && amount !== null && amount !== ''
        ? parseInt(String(amount), 10)
        : undefined;
      if (!isPass && parsedAmount !== undefined && (Number.isNaN(parsedAmount) || parsedAmount < 16 || parsedAmount > 28)) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ERROR', message: 'Bids must be between 16 and 28 (maximum bid is 28).' }));
        }
        return;
      }
      engine.submitBid(client.seat, Boolean(isPass), parsedAmount);
      break;
    }

    case 'SELECT_TRUMP': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      const { suit, cardId } = msg;
      if (typeof suit !== 'string' || !VALID_SUITS.has(suit as Suit)) return;
      if (cardId !== undefined && typeof cardId !== 'string') return;
      engine.state.players[client.seat].isBot = false;
      engine.selectTrump(client.seat, suit as Suit, cardId);
      break;
    }

    case 'PROCEED_TRUMP': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      roomManager.proceedTrumpSelection(client.roomId);
      break;
    }

    case 'PROCEED_BID':
    case 'NEXT_BID': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      roomManager.proceedBidding(client.roomId);
      break;
    }

    case 'ASK_REVEAL_TRUMP': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      engine.askToRevealTrump(client.seat);
      break;
    }

    case 'CALL_DOUBLE': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      engine.state.players[client.seat].isBot = false;
      engine.callDouble(client.seat);
      break;
    }

    case 'CALL_REDOUBLE':
    case 'CALL_DOUBLE_TO_DOUBLE': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      engine.state.players[client.seat].isBot = false;
      engine.callRedouble(client.seat);
      break;
    }

    case 'PASS_DOUBLE_CHALLENGE': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      engine.state.players[client.seat].isBot = false;
      engine.respondDoublePass(client.seat);
      break;
    }

    case 'PLAY_CARD': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      const { cardId, askToRevealTrumpFirst } = msg;
      if (typeof cardId !== 'string' || cardId.length > 24) return;
      engine.state.players[client.seat].isBot = false;
      engine.playCard(client.seat, cardId, Boolean(askToRevealTrumpFirst));
      break;
    }

    case 'START_MATCH': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      roomManager.startMatch(client.roomId, client.seat);
      break;
    }

    case 'START_BIDDING': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      roomManager.startBidding(client.roomId, client.seat);
      break;
    }

    case 'NEXT_ROUND': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      const isSolo = client.roomId === 'SOLO_ROOM' || client.roomId.startsWith('solo');
      const hostSeat = engine.state.hostSeat ?? 0;
      if (!isSolo && client.seat !== hostSeat) {
        console.warn(`[NEXT_ROUND] Non-host player at seat ${client.seat} attempted to start next round`);
        return;
      }
      if (engine.state.phase === 'ROUND_RESOLVE') {
        engine.startNewRound();
        roomManager.broadcastRoomState(client.roomId, engine.state);
      }
      break;
    }

    case 'RESTART_MATCH': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const engine = roomManager.getRoom(client.roomId);
      if (!engine) return;
      const isSolo = client.roomId === 'SOLO_ROOM' || client.roomId.startsWith('solo');
      const hostSeat = engine.state.hostSeat ?? 0;
      if (!isSolo && client.seat !== hostSeat) {
        console.warn(`[RESTART_MATCH] Non-host player at seat ${client.seat} attempted to restart match`);
        return;
      }
      engine.resetMatch();
      roomManager.broadcastRoomState(client.roomId, engine.state);
      break;
    }

    case 'CHAT': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const safeText = sanitizeChatText(msg.text);
      const safeEmoji = sanitizeEmoji(msg.emoji);
      if (!safeText && !safeEmoji) return;
      roomManager.broadcastChat(client.roomId, {
        id: `chat_${Date.now()}`,
        senderSeat: client.seat,
        senderName: sanitizeDisplayName(client.playerName, 'Player'),
        text: safeText,
        emoji: safeEmoji,
        timestamp: Date.now()
      });
      break;
    }

    case 'PLAYER_LEFT_DECISION': {
      const client = roomManager.getClient(ws);
      if (!client) return;
      const { seat, choice } = msg;
      if (choice !== 'continue' && choice !== 'bot' && choice !== 'stop') return;
      const normalizedChoice = choice === 'stop' ? 'stop' : 'continue';
      const engine = roomManager.getRoom(client.roomId);
      const targetSeat = engine?.state.playerLeftPrompt?.seat ?? (typeof seat === 'number' && seat >= 0 && seat <= 3 ? seat : client.seat);
      roomManager.handlePlayerLeftDecision(client.roomId, targetSeat as PlayerSeat, normalizedChoice);
      break;
    }
  }
}

server.listen(port, () => {
  console.log(`[28 Card Game] Server running on http://localhost:${port}`);
  console.log(`[28 Card Game] WebSocket endpoint: ws://localhost:${port}/ws`);
});

