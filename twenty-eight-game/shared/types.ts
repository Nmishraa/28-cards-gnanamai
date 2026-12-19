export type Suit = 'SPADES' | 'HEARTS' | 'CLUBS' | 'DIAMONDS';
export type Rank = '7' | '8' | 'Q' | 'K' | '10' | 'A' | '9' | 'J';

export interface Card {
  id: string; // e.g. "J_SPADES"
  suit: Suit;
  rank: Rank;
  pointValue: number; // J: 3, 9: 2, A: 1, 10: 1, K/Q/8/7: 0
  rankPower: number;  // J: 8, 9: 7, A: 6, 10: 5, K: 4, Q: 3, 8: 2, 7: 1
}

export type PlayerSeat = 0 | 1 | 2 | 3; // 0=South (You), 1=East, 2=North (Partner), 3=West
export type TeamId = 0 | 1; // Team 0 = Seats (0 & 2) [South & North], Team 1 = Seats (1 & 3) [East & West]

export type GamePhase =
  | 'LOBBY'
  | 'DEAL_1'
  | 'BIDDING'
  | 'DOUBLE_CHALLENGE'
  | 'TRUMP_SELECTION'
  | 'DEAL_2'
  | 'PLAYING'
  | 'TRICK_RESOLVE'
  | 'ROUND_RESOLVE'
  | 'MATCH_OVER';

export type DoubleChallengeStage =
  | 'NONE'
  | 'AWAITING_OPPONENT_DOUBLE'
  | 'AWAITING_BIDDER_REDOUBLE'
  | 'COMPLETE';

export interface DoubleActionRecord {
  seat: PlayerSeat;
  action: 'PASS' | 'DOUBLE' | 'DOUBLE_TO_DOUBLE';
  timestamp: number;
}

export interface Player {
  id: string;
  name: string;
  avatar: string;
  seat: PlayerSeat;
  team: TeamId;
  isBot: boolean;
  botDifficulty?: 'easy' | 'medium' | 'hard';
  hand: Card[];
  isReady: boolean;
  isConnected: boolean;
  isDisconnectedGrace?: boolean;
  graceEndsAt?: number;
  sessionId?: string;
  coins: number;
  replacedPlayerName?: string;
}

export interface BidAction {
  playerIndex: PlayerSeat;
  amount: number; // 16 to 28
  isPass: boolean;
}

export interface TrumpInfo {
  suit?: Suit;
  card?: Card;
  isRevealed: boolean;
  revealerSeat?: PlayerSeat;
  revealedInTrick?: number;
  bidderSeat?: PlayerSeat;
}

export interface PlayedCard {
  seat: PlayerSeat;
  card: Card;
  timestamp: number;
}

export interface Trick {
  trickNumber: number; // 1 to 8
  leadSeat: PlayerSeat;
  leadSuit?: Suit;
  cards: PlayedCard[];
  winnerSeat?: PlayerSeat;
  points: number;
}

export type BidMultiplier = 1 | 2 | 4;

export interface HeartScoreState {
  redHearts: number;   // 0 to 6
  blackHearts: number; // 0 to 6
}

export interface TeamHeartEvent {
  roundNumber: number;
  multiplier: BidMultiplier;
  wonRound: boolean;
  stepsRequested: number;
  stepsApplied: number;
  redHeartsBefore: number;
  redHeartsAfter: number;
  blackHeartsBefore: number;
  blackHeartsAfter: number;
  removedRedIndices: number[];
  addedRedIndices: number[];
  removedBlackIndices: number[];
  addedBlackIndices: number[];
}

export interface TeamScore {
  teamId: TeamId;
  name: string;
  players: [PlayerSeat, PlayerSeat];
  currentRoundPoints: number; // Card points collected in current round (0-28)
  gamePoints: number;         // Match pegs/chips (legacy + stakes tracking)
  roundsWon: number;
  redHearts: number;          // 0 to 6 Red Hearts (6 = Match Won)
  blackHearts: number;        // 0 to 6 Black Hearts (6 = Match Lost)
  lastHeartEvent?: TeamHeartEvent;
}

export interface GameSettings {
  mode: 'SINGLE_PLAYER' | 'MULTIPLAYER_ROOM' | 'QUICK_MATCH';
  difficulty: 'easy' | 'medium' | 'hard';
  targetGamePoints: number; // Default 6 points
  turnTimeLimit: number;    // seconds (e.g. 15 or 30, 0 for infinite)
  minBid: number;           // Default 16
  maxBid: number;           // Default 28
  isPracticeMode?: boolean;
  isTournament?: boolean;
  tournamentStage?: 1 | 2 | 3; // 1=Quarterfinal, 2=Semifinal, 3=Final
}

export interface PlayHint {
  action: 'BID' | 'PASS' | 'SELECT_TRUMP' | 'PLAY_CARD' | 'REVEAL_TRUMP';
  cardId?: string;
  bidAmount?: number;
  trumpSuit?: Suit;
  reason: string;
}

export interface PublicRoomSummary {
  roomId: string;
  hostName: string;
  humanCount: number;
  maxPlayers: number;
  difficulty: 'easy' | 'medium' | 'hard';
  phase: GamePhase;
  createdAt: number;
}

export interface PlayerStatsRecord {
  playerId: string;
  name: string;
  avatar: string;
  gamesPlayed: number;
  gamesWon: number;
  gamesLost: number;
  roundsWon: number;
  tricksWon: number;
  currentStreak: number;
  bestStreak: number;
  highestBidWon: number;
  tournamentsWon: number;
  points: number;
  coins: number;
  achievements: string[];
  dailyRewardDay: number;
  lastDailyClaimDate: string;
  recentOpponents: { name: string; avatar: string; lastPlayed: number }[];
  updatedAt: number;
}

export interface RoundResult {
  roundNumber: number;
  bidderSeat: PlayerSeat;
  bidAmount: number;
  trumpSuit: Suit;
  biddingTeamId: TeamId;
  winningTeamId?: TeamId;
  scoredTeamId?: TeamId;
  scoredTeamWon?: boolean;
  multiplier?: BidMultiplier;
  doubledBySeat?: PlayerSeat;
  redoubledBySeat?: PlayerSeat;
  teamPoints: Record<TeamId, number>; // Points each team got in cards (out of 28)
  bidderSuccess: boolean;
  gamePointsDelta: Record<TeamId, number>;
  newGamePoints: Record<TeamId, number>;
  summary: string;
}

export type JoinRequestStatus = 'pending' | 'accepted' | 'declined' | 'room_full';

export interface PendingJoinRequest {
  requestId: string;
  roomId: string;
  playerName: string;
  avatar: string;
  status: JoinRequestStatus;
  requestedAt: number;
  assignedSeat?: PlayerSeat;
}

export interface StatusNotification {
  message: string;
  type: 'info' | 'warning' | 'alert';
  seat?: PlayerSeat;
  reason?: 'quit' | 'timeout' | 'joined' | 'double' | 'redouble';
  timestamp: number;
}

export interface ChatMessage {
  id: string;
  senderSeat: PlayerSeat;
  senderName: string;
  text?: string;
  emoji?: string;
  timestamp: number;
}

export interface GameState {
  roomId: string;
  roundNumber: number;
  phase: GamePhase;
  dealerSeat: PlayerSeat;
  currentTurnSeat: PlayerSeat;
  players: Player[];
  settings: GameSettings;

  // Bidding state
  currentHighestBid: number;
  highestBidderSeat?: PlayerSeat;
  bidsHistory: BidAction[];
  consecutivePasses: number;
  biddingTurnSeat: PlayerSeat;
  biddingStarted?: boolean;
  hostSeat?: PlayerSeat;
  passedSeats?: PlayerSeat[];
  pendingJoinRequests?: PendingJoinRequest[];
  roundMultiplier?: BidMultiplier;
  doubledBySeat?: PlayerSeat;
  redoubledBySeat?: PlayerSeat;
  doubleStage?: DoubleChallengeStage;
  doubleTurnSeat?: PlayerSeat;
  doublePassedSeats?: PlayerSeat[];
  doubleActionsHistory?: DoubleActionRecord[];

  // Trump state
  trump: TrumpInfo;

  // Trick state
  currentTrick: Trick;
  completedTricks: Trick[];
  lastCompletedTrick?: Trick;

  // Scores
  teams: [TeamScore, TeamScore];
  roundResults: RoundResult[];

  // Time & Status
  turnTimeRemaining: number;
  statusMessage: string;
  statusNotification?: StatusNotification;
  playerLeftPrompt?: {
    seat: PlayerSeat;
    playerName: string;
    role: string;
    timestamp: number;
  };
  winnerTeamId?: TeamId;
  loserTeamId?: TeamId;
  matchEndReason?: 'red_hearts_won' | 'black_hearts_lost';
}

export interface MatchmakingPlayerSummary {
  name: string;
  avatar: string;
  joinedAt: number;
}

export interface MatchmakingStatusPayload {
  status: 'waiting' | 'matched' | 'cancelled';
  count: number;
  maxPlayers: number;
  players: MatchmakingPlayerSummary[];
  roomId?: string;
  message?: string;
}

