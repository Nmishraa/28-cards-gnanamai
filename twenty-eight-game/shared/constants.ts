import { Suit, Rank, PlayerSeat, TeamId } from './types.js';

export const SUITS: Suit[] = ['SPADES', 'HEARTS', 'CLUBS', 'DIAMONDS'];

export const SUIT_SYMBOLS: Record<Suit, string> = {
  SPADES: '♠',
  HEARTS: '♥',
  CLUBS: '♣',
  DIAMONDS: '♦'
};

export const SUIT_COLORS: Record<Suit, string> = {
  SPADES: '#1e293b',
  CLUBS: '#0f172a',
  HEARTS: '#dc2626',
  DIAMONDS: '#ea580c'
};

export const RANK_INFO: Record<Rank, { pointValue: number; rankPower: number; label: string }> = {
  J: { pointValue: 3, rankPower: 8, label: 'J' },
  '9': { pointValue: 2, rankPower: 7, label: '9' },
  A: { pointValue: 1, rankPower: 6, label: 'A' },
  '10': { pointValue: 1, rankPower: 5, label: '10' },
  K: { pointValue: 0, rankPower: 4, label: 'K' },
  Q: { pointValue: 0, rankPower: 3, label: 'Q' },
  '8': { pointValue: 0, rankPower: 2, label: '8' },
  '7': { pointValue: 0, rankPower: 1, label: '7' }
};

export const RANKS_IN_ORDER: Rank[] = ['J', '9', 'A', '10', 'K', 'Q', '8', '7'];

export const TOTAL_GAME_POINTS_IN_DECK = 28;
export const MIN_BID = 16;
export const MAX_BID = 28;
export const TARGET_MATCH_POINTS = 6;
export const MAX_HEARTS_PER_TEAM = 6;
export const PROGRESSION_SLOT_COUNT = MAX_HEARTS_PER_TEAM;

export const SEAT_NAMES: Record<PlayerSeat, string> = {
  0: 'South (You)',
  1: 'East (Opponent)',
  2: 'North (Partner)',
  3: 'West (Opponent)'
};

export const TEAM_NAMES: Record<TeamId, string> = {
  0: 'Team South & North',
  1: 'Team East & West'
};

export function getTeamForSeat(seat: PlayerSeat): TeamId {
  return (seat === 0 || seat === 2) ? 0 : 1;
}

export function getPartnerSeat(seat: PlayerSeat): PlayerSeat {
  return ((seat + 2) % 4) as PlayerSeat;
}

export function getNextSeat(seat: PlayerSeat): PlayerSeat {
  return ((seat + 1) % 4) as PlayerSeat;
}

