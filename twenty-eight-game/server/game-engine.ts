import {
  GameState,
  GameSettings,
  PlayerSeat,
  TeamId,
  BidMultiplier,
  Card,
  Suit,
  BidAction,
  TrumpInfo,
  Trick,
  Player
} from '../shared/types.js';
import {
  create28Deck,
  shuffleDeck,
  dealPhase1,
  dealPhase2,
  sortHand
} from '../shared/deck.js';
import {
  canAskToRevealTrump,
  getLegalMoves,
  evaluateTrick,
  calculateRoundResult,
  applyRoundToHeartCounts,
  getNormalizedHeartCounts,
  canPlayerCallDouble,
  canPlayerCallRedouble,
  canPlayerRespondDoublePass
} from '../shared/rules.js';
import {
  MIN_BID,
  MAX_BID,
  TARGET_MATCH_POINTS,
  MAX_HEARTS_PER_TEAM,
  getTeamForSeat,
  getPartnerSeat,
  getNextSeat
} from '../shared/constants.js';

export class GameEngine {
  public state: GameState;
  private remainingDeck: Card[] = [];
  private onStateChangeCallbacks: ((state: GameState) => void)[] = [];

  constructor(roomId: string, settings?: Partial<GameSettings>) {
    const defaultSettings: GameSettings = {
      mode: 'SINGLE_PLAYER',
      difficulty: 'medium',
      targetGamePoints: TARGET_MATCH_POINTS,
      turnTimeLimit: 15,
      minBid: MIN_BID,
      maxBid: MAX_BID,
      ...settings
    };

    this.state = {
      roomId,
      roundNumber: 0,
      phase: 'LOBBY',
      dealerSeat: 3, // South (0) will be next to dealer on first round
      currentTurnSeat: 0,
      players: this.createInitialPlayers(defaultSettings.difficulty),
      settings: defaultSettings,
      hostSeat: 0,
      currentHighestBid: 0,
      bidsHistory: [],
      consecutivePasses: 0,
      biddingTurnSeat: 0,
      roundMultiplier: 1,
      doubleStage: 'NONE',
      doublePassedSeats: [],
      doubleActionsHistory: [],
      trump: { isRevealed: false },
      currentTrick: { trickNumber: 1, leadSeat: 0, cards: [], points: 0 },
      completedTricks: [],
      teams: [
        {
          teamId: 0,
          name: 'Team South & North',
          players: [0, 2],
          currentRoundPoints: 0,
          gamePoints: 0,
          roundsWon: 0,
          redHearts: 0,
          blackHearts: 0
        },
        {
          teamId: 1,
          name: 'Team East & West',
          players: [1, 3],
          currentRoundPoints: 0,
          gamePoints: 0,
          roundsWon: 0,
          redHearts: 0,
          blackHearts: 0
        }
      ],
      roundResults: [],
      turnTimeRemaining: defaultSettings.turnTimeLimit,
      statusMessage: 'Ready to play 28 Card Game!'
    };
  }

  public subscribe(cb: (state: GameState) => void): () => void {
    this.onStateChangeCallbacks.push(cb);
    return () => {
      this.onStateChangeCallbacks = this.onStateChangeCallbacks.filter(c => c !== cb);
    };
  }

  private notify(): void {
    const clone = JSON.parse(JSON.stringify(this.state));
    for (const cb of this.onStateChangeCallbacks) {
      cb(clone);
    }
  }

  private createInitialPlayers(botDiff: 'easy' | 'medium' | 'hard'): Player[] {
    return [
      {
        id: 'player_south',
        name: 'You (South)',
        avatar: '👤',
        seat: 0,
        team: 0,
        isBot: false,
        hand: [],
        isReady: true,
        isConnected: true,
        coins: 1000
      },
      {
        id: 'bot_east',
        name: 'Ace',
        avatar: '🦅',
        seat: 1,
        team: 1,
        isBot: true,
        botDifficulty: botDiff,
        hand: [],
        isReady: true,
        isConnected: true,
        coins: 1000
      },
      {
        id: 'bot_north',
        name: 'Maverick',
        avatar: '🛡️',
        seat: 2,
        team: 0,
        isBot: true,
        botDifficulty: botDiff,
        hand: [],
        isReady: true,
        isConnected: true,
        coins: 1000
      },
      {
        id: 'bot_west',
        name: 'Shadow',
        avatar: '🦊',
        seat: 3,
        team: 1,
        isBot: true,
        botDifficulty: botDiff,
        hand: [],
        isReady: true,
        isConnected: true,
        coins: 1000
      }
    ];
  }

  /**
   * Starts a brand new round: deals 4 cards each and begins Bidding.
   */
  public startNewRound(): void {
    this.state.roundNumber++;
    this.state.dealerSeat = getNextSeat(this.state.dealerSeat);
    const firstBidder = getNextSeat(this.state.dealerSeat);

    // Reset round team points
    this.state.teams[0].currentRoundPoints = 0;
    this.state.teams[1].currentRoundPoints = 0;

    // Reset trick states
    this.state.currentTrick = { trickNumber: 1, leadSeat: firstBidder, cards: [], points: 0 };
    this.state.completedTricks = [];
    this.state.lastCompletedTrick = undefined;

    // Shuffle & Deal Phase 1 (4 cards each)
    const deck = shuffleDeck(create28Deck());
    const { hands, remainingDeck } = dealPhase1(deck);
    this.remainingDeck = remainingDeck;

    for (let i = 0; i < 4; i++) {
      this.state.players[i].hand = hands[i];
    }

    // Reset bidding
    this.state.phase = 'BIDDING';
    this.state.currentHighestBid = 0;
    this.state.highestBidderSeat = undefined;
    this.state.bidsHistory = [];
    this.state.consecutivePasses = 0;
    this.state.passedSeats = [];
    this.state.biddingTurnSeat = firstBidder;
    this.state.currentTurnSeat = firstBidder;
    this.state.biddingStarted = false;
    this.state.roundMultiplier = 1;
    this.state.doubledBySeat = undefined;
    this.state.redoubledBySeat = undefined;
    this.state.doubleStage = 'NONE';
    this.state.doubleTurnSeat = undefined;
    this.state.doublePassedSeats = [];
    this.state.doubleActionsHistory = [];
    this.state.trump = { isRevealed: false };
    this.state.statusMessage = `Round ${this.state.roundNumber} started. 4 cards dealt. Click Start Bidding when ready!`;

    this.notify();
  }

  /**
   * Process a player's bid or pass
   * Rule: Once a player passes in bidding, they are out of bidding and never asked again.
   * Bidding continues strictly among players who have not passed.
   */
  public submitBid(seat: PlayerSeat, isPass: boolean, amount?: number): boolean {
    if (this.state.phase !== 'BIDDING' || this.state.biddingTurnSeat !== seat) {
      return false;
    }

    if (!this.state.passedSeats) {
      this.state.passedSeats = [];
    }

    // A player who has already passed cannot bid again
    if (this.state.passedSeats.includes(seat)) {
      return false;
    }

    const player = this.state.players[seat];

    if (isPass) {
      this.state.passedSeats.push(seat);
      this.state.bidsHistory.push({ playerIndex: seat, amount: 0, isPass: true });
      this.state.consecutivePasses++;
      this.state.statusMessage = `${player.name} passed.`;
    } else {
      if (this.state.currentHighestBid >= MAX_BID) {
        return false;
      }
      const bidAmount = amount !== undefined ? amount : (this.state.currentHighestBid === 0 ? MIN_BID : this.state.currentHighestBid + 1);
      if (!Number.isInteger(bidAmount) || bidAmount <= this.state.currentHighestBid || bidAmount < MIN_BID || bidAmount > MAX_BID) {
        return false;
      }

      this.state.currentHighestBid = bidAmount;
      this.state.highestBidderSeat = seat;
      this.state.consecutivePasses = 0;
      this.state.roundMultiplier = 1;
      this.state.doubledBySeat = undefined;
      this.state.redoubledBySeat = undefined;
      this.state.bidsHistory.push({ playerIndex: seat, amount: bidAmount, isPass: false });
      this.state.statusMessage = `${player.name} bid ${bidAmount} points!`;

      // Enforce 28 as the maximum bid: immediately lock bid and close bidding once 28 is placed
      if (bidAmount === MAX_BID) {
        this.enterDoubleChallengePhase(false);
        this.notify();
        return true;
      }
    }

    // Check if bidding is complete:
    // Case A: Someone placed a bid, and all other 3 players have passed
    if (this.state.highestBidderSeat !== undefined) {
      const activeCompetitors = ([0, 1, 2, 3] as PlayerSeat[]).filter(
        s => s !== this.state.highestBidderSeat && !this.state.passedSeats?.includes(s)
      );

      if (activeCompetitors.length === 0) {
        this.enterDoubleChallengePhase(false);
        this.notify();
        return true;
      }
    }

    // Case B: All 4 players passed on first round (no bids placed)
    if (this.state.highestBidderSeat === undefined && this.state.passedSeats.length >= 4) {
      // Auto-assign dealer with min bid 16 per updated 28 rules
      const dealer = this.state.dealerSeat;
      this.state.currentHighestBid = MIN_BID;
      this.state.highestBidderSeat = dealer;
      this.enterDoubleChallengePhase(true);
      this.notify();
      return true;
    }

    // Advance bidding turn to the next player who has NOT passed
    let nextSeat = getNextSeat(seat);
    let attempts = 0;
    while (
      attempts < 4 &&
      (this.state.passedSeats.includes(nextSeat) ||
        (this.state.highestBidderSeat !== undefined && nextSeat === this.state.highestBidderSeat))
    ) {
      nextSeat = getNextSeat(nextSeat);
      attempts++;
    }

    this.state.biddingTurnSeat = nextSeat;
    this.state.currentTurnSeat = nextSeat;
    this.state.statusMessage = `${this.state.players[nextSeat].name}'s Turn to Bid`;
    this.notify();
    return true;
  }

  /**
   * Process trump card selection by the bid winner
   */
  public selectTrump(seat: PlayerSeat, suit: Suit, trumpCardId: string): boolean {
    if (this.state.phase !== 'TRUMP_SELECTION' || this.state.currentTurnSeat !== seat) {
      return false;
    }

    const player = this.state.players[seat];
    const card = player.hand.find(c => c.id === trumpCardId);
    if (!card) return false;

    // Set Trump Info
    this.state.trump = {
      suit,
      card,
      isRevealed: false,
      bidderSeat: seat
    };

    this.state.statusMessage = `${player.name} selected concealed Trump. Dealing remaining 4 cards...`;

    // Phase 2 Deal (remaining 4 cards each)
    const existingHands = this.state.players.map(p => p.hand);
    const fullHands = dealPhase2(this.remainingDeck, existingHands);

    for (let i = 0; i < 4; i++) {
      this.state.players[i].hand = fullHands[i];
    }

    // Transition to Trick Play:
    // In traditional 28, the player to dealer's left leads the first trick (or bidder per modern mode)
    const leadSeat = getNextSeat(this.state.dealerSeat);
    this.state.phase = 'PLAYING';
    this.state.currentTrick = { trickNumber: 1, leadSeat, cards: [], points: 0 };
    this.state.currentTurnSeat = leadSeat;
    this.state.statusMessage = `All 8 cards dealt! ${this.state.players[leadSeat].name} leads the first trick.`;

    this.notify();
    return true;
  }

  /**
   * Process a player asking to reveal trump
   */
  public askToRevealTrump(seat: PlayerSeat): boolean {
    if (this.state.phase !== 'PLAYING' || this.state.currentTurnSeat !== seat) {
      return false;
    }

    const player = this.state.players[seat];
    const canReveal = canAskToRevealTrump(player.hand, this.state.currentTrick, this.state.trump, seat);
    if (!canReveal) return false;

    this.state.trump.isRevealed = true;
    this.state.trump.revealerSeat = seat;
    this.state.trump.revealedInTrick = this.state.currentTrick.trickNumber;

    this.state.statusMessage = `🔔 ${player.name} asked for TRUMP! Trump is revealed as ${this.state.trump.suit}!`;
    this.notify();
    return true;
  }

  /**
   * Process a card play by the current player
   */
  public playCard(seat: PlayerSeat, cardId: string, askToRevealTrumpFirst: boolean = false): boolean {
    if (this.state.phase !== 'PLAYING' || this.state.currentTurnSeat !== seat) {
      return false;
    }

    const player = this.state.players[seat];
    let justRevealedTrump = false;

    // Handle trump reveal request if flagged
    if (askToRevealTrumpFirst && !this.state.trump.isRevealed) {
      const allowed = this.askToRevealTrump(seat);
      if (allowed) {
        justRevealedTrump = true;
      }
    }

    // Check legal moves
    const legalMoves = getLegalMoves(player.hand, this.state.currentTrick, this.state.trump, justRevealedTrump);
    const cardIndex = player.hand.findIndex(c => c.id === cardId);
    if (cardIndex === -1) return false;

    const card = player.hand[cardIndex];
    const isLegal = legalMoves.some(m => m.id === card.id);
    if (!isLegal) {
      return false;
    }

    // Play the card
    player.hand.splice(cardIndex, 1);

    if (this.state.currentTrick.cards.length === 0) {
      this.state.currentTrick.leadSuit = card.suit;
    }

    this.state.currentTrick.cards.push({
      seat,
      card,
      timestamp: Date.now()
    });

    // Check if trick is complete (4 cards played)
    if (this.state.currentTrick.cards.length === 4) {
      this.resolveCurrentTrick();
    } else {
      this.state.currentTurnSeat = getNextSeat(this.state.currentTurnSeat);
      this.state.statusMessage = `${this.state.players[this.state.currentTurnSeat].name}'s Turn to Play`;
      this.notify();
    }

    return true;
  }

  /**
   * Evaluates the completed trick and sets up the next trick or round resolution
   */
  private resolveCurrentTrick(): void {
    const trick = this.state.currentTrick;
    const { winnerSeat, points } = evaluateTrick(trick, this.state.trump);

    trick.winnerSeat = winnerSeat;
    trick.points = points;

    const winnerTeam = getTeamForSeat(winnerSeat);
    this.state.teams[winnerTeam].currentRoundPoints += points;

    this.state.completedTricks.push(trick);
    this.state.lastCompletedTrick = trick;
    this.state.phase = 'TRICK_RESOLVE';

    const winnerPlayer = this.state.players[winnerSeat];
    const pointWord = points === 1 ? '1 point' : `${points} points`;
    this.state.statusMessage = `${winnerPlayer.name} won Trick #${trick.trickNumber} with ${pointWord}!`;
    this.notify();

    // Check if all 8 tricks are finished
    if (this.state.completedTricks.length === 8) {
      setTimeout(() => {
        this.resolveRound();
      }, 3000);
    } else {
      // Discarded cards stay for exactly 3 seconds before advancing to next trick
      setTimeout(() => {
        this.state.phase = 'PLAYING';
        this.state.currentTrick = {
          trickNumber: this.state.completedTricks.length + 1,
          leadSeat: winnerSeat,
          cards: [],
          points: 0
        };
        this.state.currentTurnSeat = winnerSeat;
        this.state.statusMessage = `${winnerPlayer.name}'s Turn to Lead Trick #${this.state.currentTrick.trickNumber}.`;
        this.notify();
      }, 3000);
    }
  }

  /**
   * Picks the first eligible seat within a team for Double / Double to Double prompts.
   * Prefers an active human player over a bot when one teammate is human, preserving clockwise order otherwise.
   */
  private pickFirstEligibleTeamSeat(primarySeat: PlayerSeat): PlayerSeat {
    const partnerSeat = getPartnerSeat(primarySeat);
    const primaryIsHuman = Boolean(this.state.players[primarySeat] && !this.state.players[primarySeat].isBot);
    const partnerIsHuman = Boolean(this.state.players[partnerSeat] && !this.state.players[partnerSeat].isBot);
    if (!primaryIsHuman && partnerIsHuman) {
      return partnerSeat;
    }
    return primarySeat;
  }

  /**
   * Transitions right after bidding concludes into the strict Double -> Double to Double sequence.
   * Defending team (non-bidding team) gets the first opportunity to declare Double.
   */
  private enterDoubleChallengePhase(wasAllPass: boolean): void {
    const winnerSeat = this.state.highestBidderSeat ?? this.state.dealerSeat;
    const firstOpponentSeat = this.pickFirstEligibleTeamSeat(getNextSeat(winnerSeat));
    this.state.phase = 'DOUBLE_CHALLENGE';
    this.state.doubleStage = 'AWAITING_OPPONENT_DOUBLE';
    this.state.doubleTurnSeat = firstOpponentSeat;
    this.state.currentTurnSeat = firstOpponentSeat;
    this.state.doublePassedSeats = [];
    this.state.doubleActionsHistory = [];
    this.state.roundMultiplier = 1;
    this.state.doubledBySeat = undefined;
    this.state.redoubledBySeat = undefined;

    const bidderName = this.state.players[winnerSeat].name;
    const oppName = this.state.players[firstOpponentSeat].name;
    this.state.statusMessage = wasAllPass
      ? `All passed — ${bidderName} holds ${MIN_BID}. ${oppName}: Declare Double (2×) or Pass?`
      : `${bidderName} won the bid (${this.state.currentHighestBid} pts). ${oppName}: Declare Double (2×) or Pass?`;
  }

  private finishDoubleChallenge(statusPrefix?: string): void {
    const bidderSeat = this.state.highestBidderSeat ?? this.state.dealerSeat;
    this.state.doubleStage = 'COMPLETE';
    this.state.doubleTurnSeat = undefined;
    this.state.phase = 'TRUMP_SELECTION';
    this.state.currentTurnSeat = bidderSeat;
    const multLabel = this.state.roundMultiplier === 4
      ? '4× Double of Double'
      : (this.state.roundMultiplier === 2 ? '2× Double' : '1× Normal');
    const bidderName = this.state.players[bidderSeat].name;
    this.state.statusMessage = statusPrefix
      ? `${statusPrefix} ${bidderName}: Choose your Trump suit.`
      : `Contract locked (${this.state.currentHighestBid} pts • ${multLabel}). ${bidderName}: Choose your Trump suit.`;
  }

  /**
   * Opposing team calls DOUBLE (2x multiplier) after bidding finishes.
   */
  public callDouble(seat: PlayerSeat): boolean {
    if (!canPlayerCallDouble(this.state, seat)) {
      return false;
    }
    this.state.roundMultiplier = 2;
    this.state.doubledBySeat = seat;
    if (!this.state.doubleActionsHistory) this.state.doubleActionsHistory = [];
    this.state.doubleActionsHistory.push({ seat, action: 'DOUBLE', timestamp: Date.now() });

    const bidderSeat = this.state.highestBidderSeat ?? this.state.dealerSeat;
    const firstBidderResponder = this.pickFirstEligibleTeamSeat(bidderSeat);
    this.state.doubleStage = 'AWAITING_BIDDER_REDOUBLE';
    this.state.doublePassedSeats = [];
    this.state.doubleTurnSeat = firstBidderResponder;
    this.state.currentTurnSeat = firstBidderResponder;
    const doubleMsg = `⚡ ${this.state.players[seat].name} declared DOUBLE (2×)!`;
    this.state.statusMessage = `${doubleMsg} ${this.state.players[firstBidderResponder].name}: Double of Double (4×) or Accept?`;
    this.state.statusNotification = {
      message: doubleMsg,
      type: 'warning',
      seat,
      reason: 'double',
      timestamp: Date.now()
    };
    this.notify();
    return true;
  }

  /**
   * Bidding team responds with DOUBLE OF DOUBLE (4x multiplier).
   * Strictly prohibited unless the opposing team already declared Double.
   */
  public callRedouble(seat: PlayerSeat): boolean {
    if (!canPlayerCallRedouble(this.state, seat)) {
      return false;
    }
    this.state.roundMultiplier = 4;
    this.state.redoubledBySeat = seat;
    if (!this.state.doubleActionsHistory) this.state.doubleActionsHistory = [];
    this.state.doubleActionsHistory.push({ seat, action: 'DOUBLE_TO_DOUBLE', timestamp: Date.now() });

    const redoubleMsg = `🔥 ${this.state.players[seat].name} declared DOUBLE OF DOUBLE (4×)!`;
    this.state.statusNotification = {
      message: redoubleMsg,
      type: 'alert',
      seat,
      reason: 'redouble',
      timestamp: Date.now()
    };
    this.finishDoubleChallenge(redoubleMsg);
    this.notify();
    return true;
  }

  /**
   * Eligible team player declines Double (keeping 1x) or accepts Double (keeping 2x),
   * giving their partner a chance if they haven't responded yet, then advancing to Trump Selection.
   */
  public respondDoublePass(seat: PlayerSeat): boolean {
    if (!canPlayerRespondDoublePass(this.state, seat)) {
      return false;
    }
    if (!this.state.doublePassedSeats) this.state.doublePassedSeats = [];
    if (!this.state.doubleActionsHistory) this.state.doubleActionsHistory = [];

    this.state.doublePassedSeats.push(seat);
    this.state.doubleActionsHistory.push({ seat, action: 'PASS', timestamp: Date.now() });

    const partnerSeat = getPartnerSeat(seat);
    if (!this.state.doublePassedSeats.includes(partnerSeat)) {
      this.state.doubleTurnSeat = partnerSeat;
      this.state.currentTurnSeat = partnerSeat;
      const partnerName = this.state.players[partnerSeat].name;
      this.state.statusMessage = this.state.doubleStage === 'AWAITING_BIDDER_REDOUBLE'
        ? `${this.state.players[seat].name} accepted 2×. ${partnerName}: Double of Double (4×) or Accept?`
        : `${this.state.players[seat].name} kept Normal (1×). ${partnerName}: Declare Double (2×) or Pass?`;
      this.notify();
      return true;
    }

    if (this.state.doubleStage === 'AWAITING_BIDDER_REDOUBLE') {
      this.finishDoubleChallenge('⚡ Double (2×) locked!');
    } else {
      this.finishDoubleChallenge('Normal contract (1×).');
    }
    this.notify();
    return true;
  }

  /**
   * Independently records a win or loss for the specified team without modifying the opponent team.
   * Applies multiplier steps one heart at a time and stops immediately if 6 Red or 6 Black Hearts is reached.
   */
  public recordTeamRoundResult(
    teamId: TeamId,
    wonRound: boolean,
    roundNumber = this.state.roundNumber,
    multiplier: BidMultiplier = this.state.roundMultiplier || 1
  ): void {
    const team = this.state.teams[teamId];
    const normalized = getNormalizedHeartCounts(team);
    const updated = applyRoundToHeartCounts(normalized, wonRound, roundNumber, multiplier);

    team.redHearts = updated.redHearts;
    team.blackHearts = updated.blackHearts;
    team.lastHeartEvent = updated.event;

    if (team.redHearts >= MAX_HEARTS_PER_TEAM) {
      const loserTeam = (1 - teamId) as TeamId;
      this.state.phase = 'MATCH_OVER';
      this.state.winnerTeamId = teamId;
      this.state.loserTeamId = loserTeam;
      this.state.matchEndReason = 'red_hearts_won';
      this.state.statusMessage = `🏆 MATCH WON! ${team.name} collected all 6 Red Hearts!`;
    } else if (team.blackHearts >= MAX_HEARTS_PER_TEAM) {
      const winnerTeam = (1 - teamId) as TeamId;
      this.state.phase = 'MATCH_OVER';
      this.state.winnerTeamId = winnerTeam;
      this.state.loserTeamId = teamId;
      if (this.state.matchEndReason !== 'red_hearts_won') {
        this.state.matchEndReason = 'black_hearts_lost';
      }
      this.state.statusMessage = `MATCH LOST! ${team.name} reached 6 Black Hearts. ${this.state.teams[winnerTeam].name} Wins!`;
    }
  }

  /**
   * Resolves the round score using the authoritative roundMultiplier (1x Normal, 2x Double, 4x Double to Double).
   * Only the bidding team gains (+1/+2/+4) or loses (-1/-2/-4) hearts based on whether they fulfilled their bid;
   * the opposing (defending) team's hearts are never modified. Stops immediately at 6 Red or 6 Black Hearts.
   */
  public resolveRound(): void {
    // Idempotency guard: each completed round must update match progression strictly once
    if (
      this.state.phase === 'ROUND_RESOLVE' ||
      this.state.phase === 'MATCH_OVER' ||
      this.state.roundResults.some(r => r.roundNumber === this.state.roundNumber)
    ) {
      return;
    }

    const bidderSeat = this.state.highestBidderSeat ?? 0;
    const bidAmount = this.state.currentHighestBid || MIN_BID;
    const trumpSuit = this.state.trump.suit || 'SPADES';
    const multiplier: BidMultiplier =
      this.state.roundMultiplier === 4 ? 4 : (this.state.roundMultiplier === 2 ? 2 : 1);

    const teamCardPoints: [number, number] = [
      this.state.teams[0].currentRoundPoints,
      this.state.teams[1].currentRoundPoints
    ];

    const currentGamePoints: [number, number] = [
      this.state.teams[0].gamePoints,
      this.state.teams[1].gamePoints
    ];

    const roundResult = calculateRoundResult(
      this.state.roundNumber,
      bidderSeat,
      bidAmount,
      trumpSuit,
      teamCardPoints,
      currentGamePoints,
      multiplier,
      this.state.doubledBySeat,
      this.state.redoubledBySeat
    );

    this.state.roundResults.push(roundResult);
    this.state.teams[0].gamePoints = roundResult.newGamePoints[0];
    this.state.teams[1].gamePoints = roundResult.newGamePoints[1];

    const roundWinnerTeam: TeamId = roundResult.winningTeamId ?? (roundResult.bidderSuccess ? roundResult.biddingTeamId : ((1 - roundResult.biddingTeamId) as TeamId));
    const biddingTeamId: TeamId = roundResult.biddingTeamId;
    const defendingTeamId: TeamId = (1 - biddingTeamId) as TeamId;
    this.state.teams[roundWinnerTeam].roundsWon++;

    this.state.phase = 'ROUND_RESOLVE';
    this.state.statusMessage = roundResult.summary;

    // Only the bidding team gains or loses hearts (+1/+2/+4 on win, -1/-2/-4 on loss).
    // Opposing team hearts must remain completely unchanged.
    this.state.teams[defendingTeamId].lastHeartEvent = undefined;
    this.recordTeamRoundResult(biddingTeamId, roundResult.bidderSuccess, this.state.roundNumber, multiplier);

    this.notify();
  }

  /**
   * Reset match (only point where all Red and Black Heart counts are cleared back to 0)
   */
  public resetMatch(): void {
    this.state.roundNumber = 0;
    this.state.teams[0].gamePoints = 0;
    this.state.teams[1].gamePoints = 0;
    this.state.teams[0].currentRoundPoints = 0;
    this.state.teams[1].currentRoundPoints = 0;
    this.state.teams[0].roundsWon = 0;
    this.state.teams[1].roundsWon = 0;
    this.state.teams[0].redHearts = 0;
    this.state.teams[1].redHearts = 0;
    this.state.teams[0].blackHearts = 0;
    this.state.teams[1].blackHearts = 0;
    this.state.teams[0].lastHeartEvent = undefined;
    this.state.teams[1].lastHeartEvent = undefined;
    this.state.roundResults = [];
    this.state.winnerTeamId = undefined;
    this.state.loserTeamId = undefined;
    this.state.matchEndReason = undefined;
    this.startNewRound();
  }
}

