import { Card, Suit, Rank } from './types.js';
import { SUITS, RANKS_IN_ORDER, RANK_INFO } from './constants.js';

/**
 * Creates the standard 32-card deck for 28 Card Game
 * (7, 8, 9, 10, J, Q, K, A in all 4 suits)
 */
export function create28Deck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS_IN_ORDER) {
      const info = RANK_INFO[rank];
      deck.push({
        id: `${rank}_${suit}`,
        suit,
        rank,
        pointValue: info.pointValue,
        rankPower: info.rankPower
      });
    }
  }
  return deck;
}

/**
 * Fisher-Yates unbiased shuffle algorithm
 */
export function shuffleDeck(deck: Card[]): Card[] {
  const shuffled = [...deck];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Sort cards in a player's hand by suit and then by rank power (J high -> 7 low)
 */
export function sortHand(cards: Card[]): Card[] {
  const suitOrder: Record<Suit, number> = {
    SPADES: 0,
    HEARTS: 1,
    CLUBS: 2,
    DIAMONDS: 3
  };

  return [...cards].sort((a, b) => {
    if (a.suit !== b.suit) {
      return suitOrder[a.suit] - suitOrder[b.suit];
    }
    return b.rankPower - a.rankPower; // Higher rankPower first (J, 9, A, 10, K, Q, 8, 7)
  });
}

/**
 * Deals initial 4 cards to each player (total 16 cards)
 */
export function dealPhase1(shuffledDeck: Card[]): { hands: Card[][]; remainingDeck: Card[] } {
  const hands: Card[][] = [[], [], [], []];
  let deckIndex = 0;

  for (let c = 0; c < 4; c++) {
    for (let p = 0; p < 4; p++) {
      hands[p].push(shuffledDeck[deckIndex++]);
    }
  }

  // Sort each hand
  for (let p = 0; p < 4; p++) {
    hands[p] = sortHand(hands[p]);
  }

  return {
    hands,
    remainingDeck: shuffledDeck.slice(deckIndex)
  };
}

/**
 * Deals remaining 4 cards to each player (total remaining 16 cards)
 */
export function dealPhase2(remainingDeck: Card[], existingHands: Card[][]): Card[][] {
  const finalHands: Card[][] = [[...existingHands[0]], [...existingHands[1]], [...existingHands[2]], [...existingHands[3]]];
  let deckIndex = 0;

  for (let c = 0; c < 4; c++) {
    for (let p = 0; p < 4; p++) {
      finalHands[p].push(remainingDeck[deckIndex++]);
    }
  }

  // Sort each complete 8-card hand
  for (let p = 0; p < 4; p++) {
    finalHands[p] = sortHand(finalHands[p]);
  }

  return finalHands;
}

