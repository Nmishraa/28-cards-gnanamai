import {
  GameState,
  GameSettings,
  PlayerSeat,
  TeamId,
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
  calculateRoundResult
} from '../shared/rules.js';
import {
  MIN_BID,
  MAX_BID,
  TARGET_MATCH_POINTS,
  getTeamForSeat,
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
          roundsWon: 0
        },
        {
          teamId: 1,
          name: 'Team East & West',
          players: [1, 3],
          currentRoundPoints: 0,
          gamePoints: 0,
          roundsWon: 0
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
        name: 'East Bot',
        avatar: '🤖',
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
        name: 'North (Partner)',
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
        name: 'West Bot',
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
      const bidAmount = amount !== undefined ? amount : (this.state.currentHighestBid === 0 ? MIN_BID : this.state.currentHighestBid + 1);
      if (!Number.isInteger(bidAmount) || bidAmount <= this.state.currentHighestBid || bidAmount < MIN_BID || bidAmount > MAX_BID) {
        return false;
      }

      this.state.currentHighestBid = bidAmount;
      this.state.highestBidderSeat = seat;
      this.state.consecutivePasses = 0;
      this.state.bidsHistory.push({ playerIndex: seat, amount: bidAmount, isPass: false });
      this.state.statusMessage = `${player.name} bid ${bidAmount} points!`;
    }

    // Check if bidding is complete:
    // Case A: Someone placed a bid, and all other 3 players have passed
    if (this.state.highestBidderSeat !== undefined) {
      const activeCompetitors = ([0, 1, 2, 3] as PlayerSeat[]).filter(
        s => s !== this.state.highestBidderSeat && !this.state.passedSeats?.includes(s)
      );

      if (activeCompetitors.length === 0) {
        const winnerSeat = this.state.highestBidderSeat;
        this.state.phase = 'TRUMP_SELECTION';
        this.state.currentTurnSeat = winnerSeat;
        this.state.statusMessage = `${this.state.players[winnerSeat].name} won the bid with ${this.state.currentHighestBid}! Choose your Trump suit.`;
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
      this.state.phase = 'TRUMP_SELECTION';
      this.state.currentTurnSeat = dealer;
      this.state.statusMessage = `All players passed. Dealer ${this.state.players[dealer].name} forced with minimum bid of ${MIN_BID}. Choose Trump!`;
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
   * Resolves the round score, checks match victory condition
   */
  private resolveRound(): void {
    const bidderSeat = this.state.highestBidderSeat || 0;
    const bidAmount = this.state.currentHighestBid || MIN_BID;
    const trumpSuit = this.state.trump.suit || 'SPADES';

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
      currentGamePoints
    );

    this.state.roundResults.push(roundResult);
    this.state.teams[0].gamePoints = roundResult.newGamePoints[0];
    this.state.teams[1].gamePoints = roundResult.newGamePoints[1];

    if (roundResult.bidderSuccess) {
      this.state.teams[roundResult.biddingTeamId].roundsWon++;
    }

    this.state.phase = 'ROUND_RESOLVE';
    this.state.statusMessage = roundResult.summary;

    // Check if any team reached match victory (+6 points)
    const target = this.state.settings.targetGamePoints;
    if (this.state.teams[0].gamePoints >= target) {
      this.state.phase = 'MATCH_OVER';
      this.state.winnerTeamId = 0;
      this.state.statusMessage = `🏆 MATCH OVER! Team South & North won the match with ${this.state.teams[0].gamePoints} Game Points!`;
    } else if (this.state.teams[1].gamePoints >= target) {
      this.state.phase = 'MATCH_OVER';
      this.state.winnerTeamId = 1;
      this.state.statusMessage = `🏆 MATCH OVER! Team East & West won the match with ${this.state.teams[1].gamePoints} Game Points!`;
    }

    this.notify();
  }

  /**
   * Reset match
   */
  public resetMatch(): void {
    this.state.roundNumber = 0;
    this.state.teams[0].gamePoints = 0;
    this.state.teams[1].gamePoints = 0;
    this.state.teams[0].currentRoundPoints = 0;
    this.state.teams[1].currentRoundPoints = 0;
    this.state.teams[0].roundsWon = 0;
    this.state.teams[1].roundsWon = 0;
    this.state.roundResults = [];
    this.state.winnerTeamId = undefined;
    this.startNewRound();
  }
}

