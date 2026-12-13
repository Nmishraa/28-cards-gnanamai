import { Card, Trick, TrumpInfo, PlayerSeat, TeamId, Suit, RoundResult } from './types.js';
import { getTeamForSeat } from './constants.js';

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
  currentGamePoints: [number, number]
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

  const summary = success
    ? `Team ${biddingTeamId === 0 ? 'South & North' : 'East & West'} WON their bid of ${bidAmount} with ${pointsMade} points! (+${stakes} Game Points)`
    : `Team ${biddingTeamId === 0 ? 'South & North' : 'East & West'} FAILED their bid of ${bidAmount} (only got ${pointsMade} pts). Defending team earns +${stakes}!`;

  return {
    roundNumber,
    bidderSeat,
    bidAmount,
    trumpSuit,
    biddingTeamId,
    teamPoints: { 0: teamCardPoints[0], 1: teamCardPoints[1] },
    bidderSuccess: success,
    gamePointsDelta,
    newGamePoints,
    summary
  };
}

