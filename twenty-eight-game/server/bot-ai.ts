import { Card, Trick, TrumpInfo, Suit, GameState, PlayerSeat, PlayHint } from '../shared/types.js';
import { canAskToRevealTrump, getLegalMoves, evaluateTrick } from '../shared/rules.js';
import { SUITS, SUIT_SYMBOLS, getPartnerSeat, getTeamForSeat, MIN_BID, MAX_BID } from '../shared/constants.js';

export interface BotDecision {
  action: 'BID' | 'PASS' | 'SELECT_TRUMP' | 'PLAY_CARD' | 'REVEAL_TRUMP_AND_PLAY';
  bidAmount?: number;
  trumpSuit?: Suit;
  trumpCard?: Card;
  cardToPlay?: Card;
}

export class BotAI {
  /**
   * Collect all cards already played in this round (completed tricks + current trick)
   */
  private static getPlayedCards(state: GameState): Card[] {
    const played: Card[] = [];
    if (state.completedTricks) {
      for (const tr of state.completedTricks) {
        for (const pc of tr.cards) {
          played.push(pc.card);
        }
      }
    }
    if (state.currentTrick?.cards) {
      for (const pc of state.currentTrick.cards) {
        played.push(pc.card);
      }
    }
    return played;
  }

  /**
   * Determine whether a card is the highest remaining unplayed card of its suit
   */
  private static isCardBoss(card: Card, playedCards: Card[], ownHand: Card[]): boolean {
    const seenPowers = new Set<number>();
    for (const c of playedCards) {
      if (c.suit === card.suit) seenPowers.add(c.rankPower);
    }
    for (const c of ownHand) {
      if (c.suit === card.suit && c.id !== card.id) seenPowers.add(c.rankPower);
    }
    // Rank powers are 1..8 (7=1, 8=2, Q=3, K=4, 10=5, A=6, 9=7, J=8)
    for (let p = 8; p > card.rankPower; p--) {
      if (!seenPowers.has(p)) {
        return false; // An opponent or partner still holds a strictly higher card
      }
    }
    return true;
  }

  /**
   * Infer seats known to be void in a specific suit from completed & current tricks
   */
  private static getKnownVoidSeats(suit: Suit, state: GameState): Set<PlayerSeat> {
    const voids = new Set<PlayerSeat>();
    const allTricks = [...(state.completedTricks || []), ...(state.currentTrick ? [state.currentTrick] : [])];
    for (const tr of allTricks) {
      if (tr.leadSuit !== suit) continue;
      for (const pc of tr.cards) {
        if (pc.card.suit !== suit) {
          voids.add(pc.seat);
        }
      }
    }
    return voids;
  }

  /**
   * Decide bid for bot based on initial 4 cards and difficulty level
   */
  public static decideBid(
    seat: PlayerSeat,
    state: GameState,
    difficulty: 'easy' | 'medium' | 'hard' = 'medium'
  ): { isPass: boolean; amount: number } {
    // Maximum bid is strictly capped at 28: once reached, no player or opponent may bid higher
    if (state.currentHighestBid >= MAX_BID) {
      return { isPass: true, amount: 0 };
    }
    const player = state.players[seat];
    const hand = player.hand;
    const partnerSeat = getPartnerSeat(seat);

    // Evaluate suit strength & honors differently per difficulty tier
    const suitCounts: Record<Suit, number> = { SPADES: 0, HEARTS: 0, CLUBS: 0, DIAMONDS: 0 };
    const suitStrength: Record<Suit, number> = { SPADES: 0, HEARTS: 0, CLUBS: 0, DIAMONDS: 0 };
    let totalOffSuitBonus = 0;

    for (const card of hand) {
      suitCounts[card.suit]++;
      let val = 0.5;
      if (card.rank === 'J') val = difficulty === 'easy' ? 3.2 : (difficulty === 'hard' ? 4.8 : 4.5);
      else if (card.rank === '9') val = difficulty === 'easy' ? 2.0 : (difficulty === 'hard' ? 3.3 : 3.0);
      else if (card.rank === 'A') val = difficulty === 'easy' ? 1.0 : 1.8;
      else if (card.rank === '10') val = difficulty === 'easy' ? 0.8 : 1.2;
      suitStrength[card.suit] += val;
    }

    let bestSuit: Suit = 'SPADES';
    let bestSuitScore = -1;
    for (const s of SUITS) {
      const len = suitCounts[s];
      const hasJ = hand.some(c => c.suit === s && c.rank === 'J');
      const has9 = hand.some(c => c.suit === s && c.rank === '9');
      const pairBonus = difficulty !== 'easy' && hasJ && has9 ? (difficulty === 'hard' ? 2.4 : 2.0) : 0;
      const lenBonus = difficulty === 'easy'
        ? (len >= 3 ? 2.5 : len === 2 ? 1.0 : 0)
        : (len >= 4 ? 5.5 : len === 3 ? 3.5 : len === 2 ? 1.4 : 0);
      const score = suitStrength[s] + pairBonus + lenBonus;
      if (score > bestSuitScore) {
        bestSuitScore = score;
        bestSuit = s;
      }
    }

    // Side-suit high honors support (Medium & Hard account for off-suit winners)
    if (difficulty !== 'easy') {
      for (const card of hand) {
        if (card.suit !== bestSuit) {
          if (card.rank === 'J') totalOffSuitBonus += difficulty === 'hard' ? 2.5 : 2.2;
          else if (card.rank === '9') totalOffSuitBonus += difficulty === 'hard' ? 1.2 : 1.0;
          else if (card.rank === 'A') totalOffSuitBonus += difficulty === 'hard' ? 1.0 : 0.8;
        }
      }
    }

    const totalPower = bestSuitScore + totalOffSuitBonus;

    let maxSafeBid = 0;
    if (totalPower >= 14.5) maxSafeBid = 22;
    else if (totalPower >= 12.5) maxSafeBid = 20;
    else if (totalPower >= 10.5) maxSafeBid = 19;
    else if (totalPower >= 8.5) maxSafeBid = 18;
    else if (totalPower >= 6.8) maxSafeBid = 17;
    else if (totalPower >= 5.0) maxSafeBid = 16;

    // Easy AI: simpler, conservative bidding (typically caps around 16-18)
    if (difficulty === 'easy') {
      maxSafeBid = maxSafeBid >= MIN_BID ? Math.min(18, Math.max(MIN_BID, maxSafeBid - 2)) : 0;
    } else if (difficulty === 'hard') {
      // Hard AI: respects partner's existing bid unless holding a clearly stronger trump hand
      if (state.highestBidderSeat === partnerSeat && state.currentHighestBid >= MIN_BID) {
        if (maxSafeBid < state.currentHighestBid + 3) {
          return { isPass: true, amount: 0 };
        }
      }
      // Strong competitive push when opponents hold a cheap bid
      if (state.highestBidderSeat !== undefined && state.highestBidderSeat !== partnerSeat && maxSafeBid >= MIN_BID) {
        maxSafeBid = Math.min(24, maxSafeBid + 1);
      }
    } else {
      // Medium AI: avoids fighting partner needlessly at 17+
      if (state.highestBidderSeat === partnerSeat && state.currentHighestBid >= 17 && maxSafeBid < state.currentHighestBid + 2) {
        return { isPass: true, amount: 0 };
      }
    }

    const nextBid = state.currentHighestBid === 0 ? MIN_BID : state.currentHighestBid + 1;

    if (nextBid >= MIN_BID && nextBid <= maxSafeBid && nextBid <= MAX_BID) {
      return { isPass: false, amount: nextBid };
    }

    return { isPass: true, amount: 0 };
  }

  /**
   * Decide which suit to pick as trump and which card to set face-down.
   * Balances suit length + Jack/Nine trump control and conceals the weakest card of that suit.
   */
  public static selectTrump(
    hand: Card[],
    difficulty: 'easy' | 'medium' | 'hard' = 'medium'
  ): { trumpSuit: Suit; trumpCard: Card } {
    const suitScores: Record<Suit, number> = { SPADES: 0, HEARTS: 0, CLUBS: 0, DIAMONDS: 0 };
    const suitCounts: Record<Suit, number> = { SPADES: 0, HEARTS: 0, CLUBS: 0, DIAMONDS: 0 };

    for (const card of hand) {
      suitCounts[card.suit]++;
      if (difficulty === 'easy') {
        // Easy AI mainly looks at suit length + basic rank order without valuing J/9 combos
        suitScores[card.suit] += card.rankPower + 2;
      } else if (difficulty === 'hard') {
        suitScores[card.suit] += card.rankPower;
        if (card.rank === 'J') suitScores[card.suit] += 6;
        else if (card.rank === '9') suitScores[card.suit] += 3.5;
        else if (card.rank === 'A') suitScores[card.suit] += 1.5;
      } else {
        suitScores[card.suit] += card.rankPower;
        if (card.rank === 'J') suitScores[card.suit] += 5;
        else if (card.rank === '9') suitScores[card.suit] += 3;
      }
    }

    for (const s of SUITS) {
      if (suitCounts[s] > 0) {
        const hasJ = hand.some(c => c.suit === s && c.rank === 'J');
        const has9 = hand.some(c => c.suit === s && c.rank === '9');
        const pairSynergy = difficulty === 'hard' && hasJ && has9 ? 3.0 : 0;
        suitScores[s] += suitCounts[s] * (difficulty === 'easy' ? 2.5 : 3.5) + pairSynergy;
      }
    }

    let bestSuit: Suit = hand[0]?.suit || 'SPADES';
    let highestScore = -1;
    for (const s of SUITS) {
      if (suitCounts[s] > 0 && suitScores[s] > highestScore) {
        highestScore = suitScores[s];
        bestSuit = s;
      }
    }

    const suitCards = hand.filter(c => c.suit === bestSuit);
    // Easy AI picks first dealt card of best suit (may conceal a higher honor);
    // Medium & Hard conceal strictly the lowest-point, lowest-power card so J/9 stay playable.
    const chosenCard = difficulty === 'easy'
      ? (suitCards[0] || hand[0])
      : ([...suitCards].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0] || hand[0]);

    return {
      trumpSuit: chosenCard.suit,
      trumpCard: chosenCard
    };
  }

  /**
   * Decide which card to play in trick (and whether to reveal trump first)
   */
  public static decideCardPlay(
    seat: PlayerSeat,
    state: GameState,
    difficulty: 'easy' | 'medium' | 'hard' = 'medium'
  ): { revealTrump: boolean; card: Card } {
    const player = state.players[seat];
    const hand = player.hand;
    const trick = state.currentTrick;
    const trump = state.trump;
    const partnerSeat = getPartnerSeat(seat);
    const playedCards = this.getPlayedCards(state);

    const trickPoints = trick.cards.reduce((sum, pc) => sum + pc.card.pointValue, 0);
    const isFourthSeat = trick.cards.length === 3;

    // Helper: check if partner is currently winning AND safely likely to hold the trick
    const evalCurrent = trick.cards.length > 0 ? evaluateTrick(trick, trump) : null;
    const partnerIsWinning = evalCurrent !== null && evalCurrent.winnerSeat === partnerSeat;
    const partnerWinningCard = partnerIsWinning
      ? trick.cards.find(pc => pc.seat === partnerSeat)?.card
      : undefined;
    const partnerWinningSafely = Boolean(
      partnerIsWinning &&
      (isFourthSeat ||
        (partnerWinningCard &&
          (this.isCardBoss(partnerWinningCard, playedCards, hand) ||
            (trump.isRevealed && trump.suit && partnerWinningCard.suit === trump.suit && partnerWinningCard.rankPower >= 7))))
    );

    // 0. Check if void in lead suit and can ask to reveal trump
    const canReveal = canAskToRevealTrump(hand, trick, trump, seat);
    if (canReveal && trick.cards.length > 0) {
      const trumpsInHand = trump.suit ? hand.filter(c => c.suit === trump.suit) : [];
      if (trumpsInHand.length > 0 && !partnerWinningSafely) {
        trumpsInHand.sort((a, b) => a.rankPower - b.rankPower);
        const lowestTrump = trumpsInHand[0];
        let shouldReveal = false;
        if (difficulty === 'easy') {
          // Easy AI only reveals trump if partner isn't winning and trick already holds at least 2 points
          shouldReveal = !partnerIsWinning && trickPoints >= 2;
        } else if (difficulty === 'hard') {
          // Hard AI avoids burning a lone high-point trump (J/9) on a 0-point early trick,
          // and eagerly captures multi-point or late tricks.
          const hasZeroPtTrump = lowestTrump.pointValue === 0;
          shouldReveal = (!partnerIsWinning && (trickPoints >= 1 || (isFourthSeat && hasZeroPtTrump) || (trumpsInHand.length >= 2 && trick.cards.length >= 2)))
            || trickPoints >= 3;
        } else {
          // Medium AI reveals when trick holds points or opponent is winning
          shouldReveal = trickPoints >= 1 || !partnerIsWinning;
        }

        if (shouldReveal) {
          // Hard AI spends high trump (or boss trump) on rich contested early tricks to prevent cheap overtrumps
          const chosenTrump =
            difficulty === 'hard' && trickPoints >= 3 && !isFourthSeat && trumpsInHand.length > 1
              ? trumpsInHand[trumpsInHand.length - 1]
              : lowestTrump;
          return {
            revealTrump: true,
            card: chosenTrump
          };
        }
      }
    }

    // Get strictly legal moves
    const legalMoves = getLegalMoves(hand, trick, trump, false);
    if (legalMoves.length === 1) {
      return { revealTrump: false, card: legalMoves[0] };
    }

    // Easy AI: plays legal moves with relaxed strategy (occasional random safe play)
    if (difficulty === 'easy') {
      return { revealTrump: false, card: this.decideEasyPlay(legalMoves, trick, trump, partnerIsWinning) };
    }

    const isLeading = trick.cards.length === 0 || !trick.leadSuit;

    // 1. LEADING A TRICK
    if (isLeading) {
      return {
        revealTrump: false,
        card: this.decideLeadCard(seat, legalMoves, state, playedCards, difficulty)
      };
    }

    // 2. FOLLOWING SUIT
    const leadSuit = trick.leadSuit!;
    const isFollowingSuit = legalMoves.some(c => c.suit === leadSuit);
    if (isFollowingSuit) {
      return {
        revealTrump: false,
        card: this.decideFollowSuit(
          legalMoves,
          trick,
          trump,
          partnerIsWinning,
          partnerWinningSafely,
          isFourthSeat,
          trickPoints,
          playedCards,
          hand,
          difficulty
        )
      };
    }

    // 3. VOID IN LEAD SUIT (TRUMP CUT OR SLOUGH / PARTNER FEED)
    return {
      revealTrump: false,
      card: this.decideVoidPlay(
        legalMoves,
        trick,
        trump,
        partnerIsWinning,
        partnerWinningSafely,
        isFourthSeat,
        trickPoints,
        difficulty
      )
    };
  }

  private static decideEasyPlay(
    legalMoves: Card[],
    trick: Trick,
    trump: TrumpInfo,
    partnerIsWinning: boolean
  ): Card {
    if (trick.cards.length === 0) {
      // Easy leads a random non-point or low card
      const sorted = [...legalMoves].sort((a, b) => a.rankPower - b.rankPower);
      return sorted[Math.min(1, sorted.length - 1)];
    }
    if (partnerIsWinning) {
      const sorted = [...legalMoves].sort((a, b) => a.rankPower - b.rankPower);
      return sorted[0];
    }
    // Try to win with a winning card if available, otherwise play lowest
    const leadSuit = trick.leadSuit!;
    const sameSuit = legalMoves.filter(c => c.suit === leadSuit);
    if (sameSuit.length > 0) {
      const maxLead = trick.cards
        .filter(pc => pc.card.suit === leadSuit)
        .reduce((m, pc) => Math.max(m, pc.card.rankPower), 0);
      const winners = sameSuit.filter(c => c.rankPower > maxLead).sort((a, b) => a.rankPower - b.rankPower);
      if (winners.length > 0) return winners[0];
    }
    const zeroPts = legalMoves.filter(c => c.pointValue === 0).sort((a, b) => a.rankPower - b.rankPower);
    if (zeroPts.length > 0) return zeroPts[0];
    return [...legalMoves].sort((a, b) => a.rankPower - b.rankPower)[0];
  }

  private static decideLeadCard(
    seat: PlayerSeat,
    legalMoves: Card[],
    state: GameState,
    playedCards: Card[],
    difficulty: 'medium' | 'hard'
  ): Card {
    const trump = state.trump;
    const hand = state.players[seat].hand;
    const myTeam = getTeamForSeat(seat);
    const bidderTeam = state.highestBidderSeat !== undefined ? getTeamForSeat(state.highestBidderSeat) : -1;
    const opponents: PlayerSeat[] = ([0, 1, 2, 3] as PlayerSeat[]).filter(s => getTeamForSeat(s) !== myTeam);

    // Hard AI: If trump is revealed and our team bid and we hold boss trump + 2+ trumps, pull opponent trumps!
    if (difficulty === 'hard' && trump.isRevealed && trump.suit && myTeam === bidderTeam) {
      const myTrumps = legalMoves.filter(c => c.suit === trump.suit).sort((a, b) => b.rankPower - a.rankPower);
      const trumpsPlayed = playedCards.filter(c => c.suit === trump.suit).length;
      const trumpsRemainingOutside = 8 - trumpsPlayed - myTrumps.length;
      if (myTrumps.length >= 2 && trumpsRemainingOutside > 0 && this.isCardBoss(myTrumps[0], playedCards, hand)) {
        return myTrumps[0];
      }
    }

    // Lead an undefeated non-trump boss (e.g., Jack or promoted 9/Ace) if opponents aren't known to be void in it
    const nonTrumpMoves = trump.isRevealed && trump.suit
      ? legalMoves.filter(c => c.suit !== trump.suit)
      : legalMoves;
    const pool = nonTrumpMoves.length > 0 ? nonTrumpMoves : legalMoves;

    const bossLeads = pool.filter(c => {
      if (!this.isCardBoss(c, playedCards, hand)) return false;
      if (difficulty === 'hard' && trump.isRevealed) {
        const voidSeats = this.getKnownVoidSeats(c.suit, state);
        if (opponents.some(opp => voidSeats.has(opp))) return false; // Don't walk boss into opponent's trump!
      }
      return c.rankPower >= 6; // J, 9, or A boss
    });

    if (bossLeads.length > 0) {
      // Lead highest-point boss (cash Jack/9 safely)
      bossLeads.sort((a, b) => b.pointValue - a.pointValue || b.rankPower - a.rankPower);
      return bossLeads[0];
    }

    // Otherwise lead a safe 0-point card (avoid handing points away on lead)
    const zeroPt = pool.filter(c => c.pointValue === 0).sort((a, b) => a.rankPower - b.rankPower);
    if (zeroPt.length > 0) {
      return zeroPt[0];
    }

    // Fallback: lowest-point, lowest-rank card
    return [...pool].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
  }

  private static decideFollowSuit(
    legalMoves: Card[],
    trick: Trick,
    trump: TrumpInfo,
    partnerIsWinning: boolean,
    partnerWinningSafely: boolean,
    isFourthSeat: boolean,
    trickPoints: number,
    playedCards: Card[],
    hand: Card[],
    difficulty: 'medium' | 'hard'
  ): Card {
    const leadSuit = trick.leadSuit!;
    const trumpPlayedInTrick = Boolean(
      trump.isRevealed && trump.suit && trump.suit !== leadSuit && trick.cards.some(pc => pc.card.suit === trump.suit)
    );

    // If partner is safely winning: FEED points on Hard AI (especially 4th seat!), or duck cleanly
    if (partnerWinningSafely) {
      if (difficulty === 'hard') {
        // Feed 10 or A (1pt) or unprotected 9 (2pts) — avoid wasting a boss Jack if we have other points
        const feedable = legalMoves
          .filter(c => c.pointValue > 0 && !(c.rank === 'J' && !isFourthSeat))
          .sort((a, b) => b.pointValue - a.pointValue || a.rankPower - b.rankPower);
        if (feedable.length > 0) return feedable[0];
      }
      // Otherwise duck with lowest-point, lowest-power card
      return [...legalMoves].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
    }

    // If trick was already cut by an opponent's trump, we CANNOT win by following lead suit — duck lowest points!
    if (trumpPlayedInTrick) {
      return [...legalMoves].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
    }

    // Find highest lead-suit card currently in the trick
    const maxLeadPower = trick.cards
      .filter(pc => pc.card.suit === leadSuit)
      .reduce((m, pc) => Math.max(m, pc.card.rankPower), 0);
    const winningCards = legalMoves
      .filter(c => c.rankPower > maxLeadPower)
      .sort((a, b) => a.rankPower - b.rankPower);

    // Partner is winning right now, but another opponent still plays after us
    if (partnerIsWinning && !isFourthSeat) {
      if (difficulty === 'hard' && trickPoints >= 2) {
        // If trick is rich and we hold the boss card, secure it!
        const bossWinner = winningCards.find(c => this.isCardBoss(c, playedCards, hand));
        if (bossWinner) return bossWinner;
      }
      // Otherwise don't overtake partner unnecessarily — play lowest card
      return [...legalMoves].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
    }

    // Opponent is winning: win with cheapest card that beats them (or boss if 3rd seat on high-value trick)
    if (winningCards.length > 0) {
      if (difficulty === 'hard' && !isFourthSeat && trickPoints >= 2) {
        const bossWinner = winningCards.find(c => this.isCardBoss(c, playedCards, hand));
        if (bossWinner) return bossWinner;
      }
      return winningCards[0];
    }

    // Cannot win: ALWAYS sacrifice lowest-point, lowest-power card (never throw J/9 to opponent!)
    return [...legalMoves].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
  }

  private static decideVoidPlay(
    legalMoves: Card[],
    trick: Trick,
    trump: TrumpInfo,
    partnerIsWinning: boolean,
    partnerWinningSafely: boolean,
    isFourthSeat: boolean,
    trickPoints: number,
    difficulty: 'medium' | 'hard'
  ): Card {
    const trumpsInHand = trump.isRevealed && trump.suit
      ? legalMoves.filter(c => c.suit === trump.suit).sort((a, b) => a.rankPower - b.rankPower)
      : [];
    const nonTrumps = trump.isRevealed && trump.suit
      ? legalMoves.filter(c => c.suit !== trump.suit)
      : legalMoves;

    // 1. Partner is winning safely -> NEVER trump partner! Feed points (Hard AI) or discard 0-pt card!
    if (partnerWinningSafely) {
      if (difficulty === 'hard' && nonTrumps.length > 0) {
        // Feed non-trump point cards (10, A, or lone 9 — keep Jacks unless 4th seat and desperate)
        const feedPool = nonTrumps
          .filter(c => c.pointValue > 0 && c.rank !== 'J')
          .sort((a, b) => b.pointValue - a.pointValue || a.rankPower - b.rankPower);
        if (feedPool.length > 0) return feedPool[0];
      }
      const safePool = nonTrumps.length > 0 ? nonTrumps : legalMoves;
      return [...safePool].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
    }

    // 2. Opponent is winning (or partner's card is weak with opponent behind) -> consider cutting with trump!
    if (trump.isRevealed && trump.suit && trumpsInHand.length > 0 && !partnerIsWinning) {
      // Check if another trump was already played in this trick — must OVER-TRUMP to win!
      const trumpsOnTable = trick.cards.filter(pc => pc.card.suit === trump.suit);
      const maxTableTrumpPower = trumpsOnTable.reduce((m, pc) => Math.max(m, pc.card.rankPower), 0);
      const beatingTrumps = trumpsInHand.filter(c => c.rankPower > maxTableTrumpPower);

      if (beatingTrumps.length > 0) {
        // Only spend a high-point trump (J/9) if trick has points or it's late/important
        const cheapestBeater = beatingTrumps[0];
        const worthCutting = trickPoints >= 1 || cheapestBeater.pointValue === 0 || isFourthSeat;
        if (worthCutting) {
          return cheapestBeater;
        }
      }
    }

    // 3. Otherwise slough lowest-point, lowest-power non-trump card (never throw away J/9/trumps for free)
    const sloughPool = nonTrumps.length > 0 ? nonTrumps : legalMoves;
    const zeroPt = sloughPool.filter(c => c.pointValue === 0).sort((a, b) => a.rankPower - b.rankPower);
    if (zeroPt.length > 0) return zeroPt[0];

    return [...sloughPool].sort((a, b) => a.pointValue - b.pointValue || a.rankPower - b.rankPower)[0];
  }

  /**
   * Decide whether a bot calls Double (when on defending team), Double to Double (when on bidding team),
   * or Pass during the post-bidding DOUBLE_CHALLENGE phase.
   */
  public static decideDoubleAction(
    seat: PlayerSeat,
    state: GameState,
    difficulty: 'easy' | 'medium' | 'hard' = 'medium'
  ): 'DOUBLE' | 'DOUBLE_TO_DOUBLE' | 'PASS' {
    const player = state.players[seat];
    if (!player || state.phase !== 'DOUBLE_CHALLENGE') return 'PASS';

    const hand = player.hand || [];
    const handPoints = hand.reduce((sum, c) => sum + (c.pointValue || 0), 0);
    const jacks = hand.filter(c => c.rank === 'J').length;
    const nines = hand.filter(c => c.rank === '9').length;
    const suitCounts: Record<Suit, number> = { SPADES: 0, HEARTS: 0, CLUBS: 0, DIAMONDS: 0 };
    for (const c of hand) suitCounts[c.suit]++;
    const maxSuitLen = Math.max(...Object.values(suitCounts));

    if (state.doubleStage === 'AWAITING_OPPONENT_DOUBLE') {
      const bid = state.currentHighestBid || MIN_BID;
      if (difficulty === 'easy') {
        return (jacks >= 2 && handPoints >= 8) ? 'DOUBLE' : 'PASS';
      }
      if (difficulty === 'hard') {
        if (jacks >= 2 || (jacks >= 1 && nines >= 1 && handPoints >= 6) || (handPoints >= 7 && bid >= 18) || (handPoints >= 8 && maxSuitLen >= 3)) {
          return 'DOUBLE';
        }
        return 'PASS';
      }
      // medium
      if ((jacks >= 2 && handPoints >= 6) || (jacks >= 1 && handPoints >= 6 && bid >= 18) || (handPoints >= 8 && bid >= 19)) {
        return 'DOUBLE';
      }
      return 'PASS';
    }

    if (state.doubleStage === 'AWAITING_BIDDER_REDOUBLE' && state.doubledBySeat !== undefined) {
      const bid = state.currentHighestBid || MIN_BID;
      if (difficulty === 'easy') {
        return (jacks >= 2 && nines >= 1 && maxSuitLen >= 3 && bid <= 16) ? 'DOUBLE_TO_DOUBLE' : 'PASS';
      }
      if (difficulty === 'hard') {
        if ((jacks >= 2 && (nines >= 1 || maxSuitLen >= 3)) || (handPoints >= 8 && bid <= 19) || (jacks >= 1 && nines >= 2 && bid <= 18)) {
          return 'DOUBLE_TO_DOUBLE';
        }
        return 'PASS';
      }
      // medium
      if ((jacks >= 2 && nines >= 1) || (handPoints >= 8 && bid <= 18)) {
        return 'DOUBLE_TO_DOUBLE';
      }
      return 'PASS';
    }

    return 'PASS';
  }

  /**
   * Generate a clear, rules-accurate playing hint for human beginners (Practice / Hints mode)
   */
  public static getHint(seat: PlayerSeat, state: GameState): PlayHint | null {
    const player = state.players[seat];
    if (!player || player.hand.length === 0) return null;

    if (state.phase === 'BIDDING' && state.biddingTurnSeat === seat) {
      const dec = this.decideBid(seat, state, 'hard');
      if (dec.isPass) {
        return {
          action: 'PASS',
          reason: 'Your 4-card hand is light on Jacks/Nines — passing is the safest move.'
        };
      }
      return {
        action: 'BID',
        bidAmount: dec.amount,
        reason: `Strong honors in hand — bidding ${dec.amount} gives your team good trump control.`
      };
    }

    if (state.phase === 'TRUMP_SELECTION' && state.currentTurnSeat === seat) {
      const dec = this.selectTrump(player.hand);
      return {
        action: 'SELECT_TRUMP',
        cardId: dec.trumpCard.id,
        trumpSuit: dec.trumpSuit,
        reason: `Pick ${dec.trumpCard.rank}${SUIT_SYMBOLS[dec.trumpSuit]} to set ${dec.trumpSuit} as Trump while keeping higher honors playable.`
      };
    }

    if (state.phase === 'PLAYING' && state.currentTurnSeat === seat) {
      const dec = this.decideCardPlay(seat, state, 'hard');
      const card = dec.card;
      const sym = SUIT_SYMBOLS[card.suit];

      if (dec.revealTrump) {
        return {
          action: 'REVEAL_TRUMP',
          cardId: card.id,
          reason: `You're void in the led suit — Ask to Reveal Trump and cut with ${card.rank}${sym}!`
        };
      }

      const trick = state.currentTrick;
      const partnerSeat = getPartnerSeat(seat);
      const isLeading = trick.cards.length === 0;
      let reason = `Play ${card.rank}${sym}`;

      if (isLeading) {
        if (card.rank === 'J' || card.rank === '9') {
          reason = `Lead ${card.rank}${sym} (${card.pointValue} pts) — strong control card to command the trick.`;
        } else {
          reason = `Lead safe ${card.rank}${sym} to probe suits without risking valuable points.`;
        }
      } else {
        const evalBefore = evaluateTrick(trick, state.trump);
        const partnerWinning = evalBefore.winnerSeat === partnerSeat;
        const simTrick: Trick = {
          ...trick,
          cards: [...trick.cards, { seat, card, timestamp: Date.now() }]
        };
        const evalAfter = evaluateTrick(simTrick, state.trump);

        if (partnerWinning && evalAfter.winnerSeat === partnerSeat) {
          reason = card.pointValue > 0
            ? `Partner is winning! Feed ${card.rank}${sym} (+${card.pointValue} pts) to boost your team score.`
            : `Partner is winning — play safe ${card.rank}${sym} and save your high cards.`;
        } else if (evalAfter.winnerSeat === seat) {
          const isTrumpCut = state.trump.isRevealed && state.trump.suit === card.suit && card.suit !== trick.leadSuit;
          reason = isTrumpCut
            ? `Cut the trick with trump ${card.rank}${sym} to capture ${evalAfter.points} pts!`
            : `Play ${card.rank}${sym} to take the lead and win this trick (${evalAfter.points} pts).`;
        } else {
          reason = `Cannot beat the lead — duck with ${card.rank}${sym} (${card.pointValue} pts) to minimize loss.`;
        }
      }

      return {
        action: 'PLAY_CARD',
        cardId: card.id,
        reason
      };
    }

    return null;
  }
}
