import {
  Card,
  Trick,
  TrumpInfo,
  PlayerSeat,
  TeamId,
  Suit,
  RoundResult,
  BidMultiplier,
  GameState,
  HeartScoreState,
  TeamHeartEvent
} from './types.js';
import { getTeamForSeat, MAX_HEARTS_PER_TEAM } from './constants.js';

/**
 * Checks whether a player can ask to reveal trump on their turn.
 * Rule: Trump can be asked to reveal if you have NO cards in hand of the same led suit
 * (including in the first trick).
 * When leading a trick (no card has been led yet), trump cannot be asked to reveal.
 */
export function canAskToRevealTrump(hand: Card[], trick: Trick, trump: TrumpInfo, seat?: PlayerSeat): boolean {
  if (trump.isRevealed) return false;

  // A suit has been led in the trick -> player can ask to reveal trump IF AND ONLY IF they have NO cards of that suit in hand
  if (trick && trick.leadSuit && trick.cards.length > 0) {
    const hasLeadSuit = hand.some(c => c.suit === trick.leadSuit);
    return !hasLeadSuit;
  }

  // When leading a trick (no suit led yet), trump cannot be asked to reveal
  return false;
}

/**
 * Returns all cards in the player's hand that are legal to play according to 28 rules.
 */
export function getLegalMoves(
  hand: Card[],
  trick: Trick,
  trump: TrumpInfo,
  justRevealedTrumpOnThisTurn: boolean = false
): Card[] {
  if (hand.length === 0) return [];

  // 1. Leading the trick (first card played)
  if (trick.cards.length === 0 || !trick.leadSuit) {
    // If trump is NOT revealed, bidder cannot lead with the concealed trump card (unless only that card remains)
    if (!trump.isRevealed && trump.card) {
      const nonTrumpCards = hand.filter(c => c.id !== trump.card?.id);
      if (nonTrumpCards.length > 0) {
        return nonTrumpCards;
      }
    }
    return [...hand];
  }

  const leadSuit = trick.leadSuit;
  const cardsOfLeadSuit = hand.filter(c => c.suit === leadSuit);

  // 2. Following suit: If holding lead suit, MUST follow suit!
  if (cardsOfLeadSuit.length > 0) {
    return cardsOfLeadSuit;
  }

  // 3. Void in lead suit:
  // If player just asked to reveal trump on this exact turn:
  if (justRevealedTrumpOnThisTurn && trump.suit) {
    const trumpsInHand = hand.filter(c => c.suit === trump.suit);
    if (trumpsInHand.length > 0) {
      // Must play trump if they have one!
      return trumpsInHand;
    }
    // If they have no trumps, they can play any card
    return [...hand];
  }

  // If trump is already revealed (in past tricks or earlier):
  if (trump.isRevealed) {
    // Player may play any card (trump to cut, or slough another suit)
    return [...hand];
  }

  // If trump is NOT revealed:
  // Player can discard any card (except the concealed trump card if held by bidder and other cards available)
  if (!trump.isRevealed && trump.card) {
    const nonTrumpConcealed = hand.filter(c => c.id !== trump.card?.id);
    if (nonTrumpConcealed.length > 0) {
      return nonTrumpConcealed;
    }
  }

  return [...hand];
}

/**
 * Determines the winner and points of a completed 4-card trick.
 */
export function evaluateTrick(trick: Trick, trump: TrumpInfo): { winnerSeat: PlayerSeat; points: number } {
  if (trick.cards.length === 0) {
    throw new Error('Cannot evaluate empty trick');
  }

  let totalPoints = 0;
  for (const pc of trick.cards) {
    totalPoints += pc.card.pointValue;
  }

  const leadSuit = trick.leadSuit || trick.cards[0].card.suit;

  // Check if any trump card was played while/after trump was revealed
  let winningPlayedCard = trick.cards[0];
  let trumpWasCut = false;

  if (trump.isRevealed && trump.suit) {
    // Find all trump cards played
    const trumpCards = trick.cards.filter(pc => pc.card.suit === trump.suit);
    if (trumpCards.length > 0) {
      trumpWasCut = true;
      // Highest rankPower trump wins
      let highestTrump = trumpCards[0];
      for (let i = 1; i < trumpCards.length; i++) {
        if (trumpCards[i].card.rankPower > highestTrump.card.rankPower) {
          highestTrump = trumpCards[i];
        }
      }
      winningPlayedCard = highestTrump;
    }
  }

  // If no trump card won, highest card of lead suit wins
  if (!trumpWasCut) {
    let highestLead = trick.cards.find(pc => pc.card.suit === leadSuit) || trick.cards[0];
    for (const pc of trick.cards) {
      if (pc.card.suit === leadSuit && pc.card.rankPower > highestLead.card.rankPower) {
        highestLead = pc;
      }
    }
    winningPlayedCard = highestLead;
  }

  return {
    winnerSeat: winningPlayedCard.seat,
    points: totalPoints
  };
}

/**
 * Calculates the game points delta at round completion.
 * Bidder Team needs to achieve >= bid amount.
 * Standard stakes:
 * - Bid < 20: 1 game point
 * - Bid 20 - 27: 2 game points
 * - Bid 28: 3 game points
 * Penalty for failing is equal to the stakes.
 */
export function calculateRoundResult(
  roundNumber: number,
  bidderSeat: PlayerSeat,
  bidAmount: number,
  trumpSuit: Suit,
  teamCardPoints: [number, number],
  currentGamePoints: [number, number],
  multiplier: BidMultiplier = 1,
  doubledBySeat?: PlayerSeat,
  redoubledBySeat?: PlayerSeat
): RoundResult {
  const biddingTeamId = getTeamForSeat(bidderSeat);
  const defendingTeamId: TeamId = biddingTeamId === 0 ? 1 : 0;

  const pointsMade = teamCardPoints[biddingTeamId];
  const success = pointsMade >= bidAmount;

  let stakes = 1;
  if (bidAmount >= 28) stakes = 3;
  else if (bidAmount >= 20) stakes = 2;

  const gamePointsDelta: Record<TeamId, number> = { 0: 0, 1: 0 };

  if (success) {
    gamePointsDelta[biddingTeamId] = +stakes;
    gamePointsDelta[defendingTeamId] = 0;
  } else {
    gamePointsDelta[biddingTeamId] = -stakes;
    gamePointsDelta[defendingTeamId] = +stakes;
  }

  const newGamePoints: Record<TeamId, number> = {
    0: currentGamePoints[0] + gamePointsDelta[0],
    1: currentGamePoints[1] + gamePointsDelta[1]
  };

  const winningTeamId: TeamId = success ? biddingTeamId : defendingTeamId;
  const bidderTeamName = biddingTeamId === 0 ? 'South & North' : 'East & West';

  const multSuffix = multiplier === 4 ? ' [DOUBLE TO DOUBLE 4×]' : (multiplier === 2 ? ' [DOUBLE 2×]' : '');
  const summary = success
    ? `Team ${bidderTeamName} WON their bid of ${bidAmount} with ${pointsMade} points!${multSuffix}`
    : `Team ${bidderTeamName} FAILED their bid of ${bidAmount} (only got ${pointsMade} pts).${multSuffix}`;

  return {
    roundNumber,
    bidderSeat,
    bidAmount,
    trumpSuit,
    biddingTeamId,
    winningTeamId,
    scoredTeamId: biddingTeamId,
    scoredTeamWon: success,
    multiplier,
    doubledBySeat,
    redoubledBySeat,
    teamPoints: { 0: teamCardPoints[0], 1: teamCardPoints[1] },
    bidderSuccess: success,
    gamePointsDelta,
    newGamePoints,
    summary
  };
}

/**
 * Opposing (defending) team gets the first opportunity after bidding to declare Double (2x).
 * Eligible for any un-passed player on the opposing team during AWAITING_OPPONENT_DOUBLE.
 */
export function canPlayerCallDouble(
  state: Pick<GameState, 'phase' | 'highestBidderSeat' | 'roundMultiplier' | 'doubleStage' | 'doublePassedSeats'>,
  seat: PlayerSeat
): boolean {
  if (state.phase !== 'DOUBLE_CHALLENGE') return false;
  if (state.doubleStage !== 'AWAITING_OPPONENT_DOUBLE') return false;
  if (state.highestBidderSeat === undefined) return false;
  if ((state.roundMultiplier || 1) !== 1) return false;
  if (state.doublePassedSeats?.includes(seat)) return false;
  return getTeamForSeat(seat) !== getTeamForSeat(state.highestBidderSeat);
}

/**
 * Bidding team gets the option to declare Double of Double (4x) ONLY after opposing team declared Double.
 * Eligible for any un-passed player on the bidding team during AWAITING_BIDDER_REDOUBLE.
 */
export function canPlayerCallRedouble(
  state: Pick<GameState, 'phase' | 'highestBidderSeat' | 'roundMultiplier' | 'doubleStage' | 'doublePassedSeats' | 'doubledBySeat'>,
  seat: PlayerSeat
): boolean {
  if (state.phase !== 'DOUBLE_CHALLENGE') return false;
  if (state.doubleStage !== 'AWAITING_BIDDER_REDOUBLE') return false;
  if (state.highestBidderSeat === undefined || state.doubledBySeat === undefined) return false;
  if ((state.roundMultiplier || 1) !== 2) return false;
  if (state.doublePassedSeats?.includes(seat)) return false;
  return getTeamForSeat(seat) === getTeamForSeat(state.highestBidderSeat);
}

export function canPlayerRespondDoublePass(
  state: Pick<GameState, 'phase' | 'highestBidderSeat' | 'doubleStage' | 'doublePassedSeats'>,
  seat: PlayerSeat
): boolean {
  if (state.phase !== 'DOUBLE_CHALLENGE') return false;
  if (state.highestBidderSeat === undefined) return false;
  if (state.doublePassedSeats?.includes(seat)) return false;
  const bidderTeam = getTeamForSeat(state.highestBidderSeat);
  const playerTeam = getTeamForSeat(seat);
  if (state.doubleStage === 'AWAITING_OPPONENT_DOUBLE') {
    return playerTeam !== bidderTeam;
  }
  if (state.doubleStage === 'AWAITING_BIDDER_REDOUBLE') {
    return playerTeam === bidderTeam;
  }
  return false;
}

export function clampHeartCount(value: unknown): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 0;
  return Math.max(0, Math.min(MAX_HEARTS_PER_TEAM, num));
}

export function getNormalizedHeartCounts(team?: Partial<HeartScoreState>): HeartScoreState {
  return {
    redHearts: clampHeartCount(team?.redHearts ?? 0),
    blackHearts: clampHeartCount(team?.blackHearts ?? 0)
  };
}

/**
 * Correct Final Heart Scoring Logic with Double (2x) and Redouble (4x) Multipliers:
 * - Applies each heart step one at a time, stopping immediately if 6 Red Hearts (victory)
 *   or 6 Black Hearts (defeat) is reached.
 * - Positive progression (win):
 *   1. First remove black hearts one at a time while blackHearts > 0 (never add red while black remains).
 *   2. Only after blackHearts === 0, add red hearts one at a time up to 6.
 * - Negative progression (loss):
 *   1. First remove red hearts one at a time while redHearts > 0 (never add black while red remains).
 *   2. Only after redHearts === 0, add black hearts one at a time up to 6.
 */
export function applyRoundToHeartCounts(
  current: HeartScoreState,
  wonRound: boolean,
  roundNumber: number,
  multiplier: BidMultiplier = 1
): { redHearts: number; blackHearts: number; event: TeamHeartEvent } {
  const redBefore = clampHeartCount(current.redHearts);
  const blackBefore = clampHeartCount(current.blackHearts);
  const stepsRequested: number = multiplier === 4 ? 4 : (multiplier === 2 ? 2 : 1);

  let red = redBefore;
  let black = blackBefore;
  let stepsApplied = 0;
  const removedRedIndices: number[] = [];
  const addedRedIndices: number[] = [];
  const removedBlackIndices: number[] = [];
  const addedBlackIndices: number[] = [];

  for (let i = 0; i < stepsRequested; i++) {
    // Stop immediately if match-ending condition is already reached
    if (red >= MAX_HEARTS_PER_TEAM || black >= MAX_HEARTS_PER_TEAM) {
      break;
    }

    if (wonRound) {
      if (black > 0) {
        black -= 1;
        removedBlackIndices.push(black);
        stepsApplied++;
      } else if (red < MAX_HEARTS_PER_TEAM) {
        addedRedIndices.push(red);
        red += 1;
        stepsApplied++;
        if (red >= MAX_HEARTS_PER_TEAM) break;
      } else {
        break;
      }
    } else {
      if (red > 0) {
        red -= 1;
        removedRedIndices.push(red);
        stepsApplied++;
      } else if (black < MAX_HEARTS_PER_TEAM) {
        addedBlackIndices.push(black);
        black += 1;
        stepsApplied++;
        if (black >= MAX_HEARTS_PER_TEAM) break;
      } else {
        break;
      }
    }
  }

  return {
    redHearts: red,
    blackHearts: black,
    event: {
      roundNumber,
      multiplier,
      wonRound,
      stepsRequested,
      stepsApplied,
      redHeartsBefore: redBefore,
      redHeartsAfter: red,
      blackHeartsBefore: blackBefore,
      blackHeartsAfter: black,
      removedRedIndices,
      addedRedIndices,
      removedBlackIndices,
      addedBlackIndices
    }
  };
}

