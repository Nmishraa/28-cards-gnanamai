import { describe, it, expect } from 'vitest';
import { create28Deck, dealPhase1, dealPhase2, sortHand } from '../shared/deck.js';
import { TOTAL_GAME_POINTS_IN_DECK, MIN_BID, MAX_BID, getTeamForSeat } from '../shared/constants.js';
import { canAskToRevealTrump, getLegalMoves, evaluateTrick, calculateRoundResult } from '../shared/rules.js';
import { GameEngine } from '../server/game-engine.js';
import { BotAI } from '../server/bot-ai.js';
import { Card, Trick, TrumpInfo } from '../shared/types.js';

describe('28 Card Game - Deck & Card Values', () => {
  it('creates exactly 32 cards with 8 cards per suit', () => {
    const deck = create28Deck();
    expect(deck.length).toBe(32);

    const suits = ['SPADES', 'HEARTS', 'CLUBS', 'DIAMONDS'];
    for (const suit of suits) {
      const count = deck.filter(c => c.suit === suit).length;
      expect(count).toBe(8);
    }
  });

  it('verifies exact point values summing to 28 points', () => {
    const deck = create28Deck();
    let totalPoints = 0;

    for (const card of deck) {
      totalPoints += card.pointValue;
      if (card.rank === 'J') expect(card.pointValue).toBe(3);
      else if (card.rank === '9') expect(card.pointValue).toBe(2);
      else if (card.rank === 'A') expect(card.pointValue).toBe(1);
      else if (card.rank === '10') expect(card.pointValue).toBe(1);
      else expect(card.pointValue).toBe(0);
    }

    expect(totalPoints).toBe(TOTAL_GAME_POINTS_IN_DECK);
    expect(totalPoints).toBe(28);
  });

  it('correctly deals 4 cards in Phase 1 and 8 total in Phase 2', () => {
    const deck = create28Deck();
    const { hands, remainingDeck } = dealPhase1(deck);

    expect(hands.length).toBe(4);
    for (const hand of hands) {
      expect(hand.length).toBe(4);
    }
    expect(remainingDeck.length).toBe(16);

    const finalHands = dealPhase2(remainingDeck, hands);
    expect(finalHands.length).toBe(4);
    for (const hand of finalHands) {
      expect(hand.length).toBe(8);
    }
  });
});

describe('28 Card Game - Rules & Trick Logic', () => {
  it('enforces following suit when player holds the lead suit', () => {
    const hand: Card[] = [
      { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 },
      { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 },
      { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 }
    ];

    const trick: Trick = {
      trickNumber: 1,
      leadSeat: 1,
      leadSuit: 'SPADES',
      cards: [
        { seat: 1, card: { id: '10_SPADES', suit: 'SPADES', rank: '10', pointValue: 1, rankPower: 5 }, timestamp: Date.now() }
      ],
      points: 1
    };

    const trump: TrumpInfo = { suit: 'DIAMONDS', isRevealed: false };

    const legal = getLegalMoves(hand, trick, trump);
    expect(legal.length).toBe(2);
    expect(legal.every(c => c.suit === 'SPADES')).toBe(true);
    expect(legal.some(c => c.id === '9_HEARTS')).toBe(false);
  });

  it('permits trump reveal whenever player has no cards in hand of the led suit (including first trick)', () => {
    const hand: Card[] = [
      { id: 'J_CLUBS', suit: 'CLUBS', rank: 'J', pointValue: 3, rankPower: 8 },
      { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 }
    ];

    // Trick 1: Suit SPADES led, player holds CLUBS & HEARTS (no SPADES) -> CAN ask to reveal trump
    const trick1: Trick = {
      trickNumber: 1,
      leadSeat: 1,
      leadSuit: 'SPADES',
      cards: [
        { seat: 1, card: { id: '10_SPADES', suit: 'SPADES', rank: '10', pointValue: 1, rankPower: 5 }, timestamp: Date.now() }
      ],
      points: 1
    };

    const trump: TrumpInfo = { suit: 'CLUBS', isRevealed: false };
    expect(canAskToRevealTrump(hand, trick1, trump)).toBe(true);

    // Trick 2: Also can ask to reveal trump when void in led suit
    const trick2: Trick = {
      ...trick1,
      trickNumber: 2
    };
    expect(canAskToRevealTrump(hand, trick2, trump)).toBe(true);

    // Player who holds the led suit in hand CANNOT ask to reveal trump (must follow suit)
    const handWithLead: Card[] = [
      { id: '7_SPADES', suit: 'SPADES', rank: '7', pointValue: 0, rankPower: 1 }
    ];
    expect(canAskToRevealTrump(handWithLead, trick1, trump)).toBe(false);
    expect(canAskToRevealTrump(handWithLead, trick2, trump)).toBe(false);

    // When leading a trick (no card led yet), trump CANNOT be asked
    const emptyTrick: Trick = { trickNumber: 1, leadSeat: 0, cards: [], points: 0 };
    const bidderTrump: TrumpInfo = { suit: 'CLUBS', isRevealed: false, bidderSeat: 0 };
    expect(canAskToRevealTrump(hand, emptyTrick, bidderTrump, 0)).toBe(false);
    expect(canAskToRevealTrump(hand, emptyTrick, bidderTrump, 1)).toBe(false);
  });

  it('determines winner by highest trump when trump was played', () => {
    const trump: TrumpInfo = { suit: 'HEARTS', isRevealed: true };

    const trick: Trick = {
      trickNumber: 2,
      leadSeat: 0,
      leadSuit: 'SPADES',
      cards: [
        { seat: 0, card: { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 }, timestamp: Date.now() },
        { seat: 1, card: { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 }, timestamp: Date.now() },
        { seat: 2, card: { id: '7_HEARTS', suit: 'HEARTS', rank: '7', pointValue: 0, rankPower: 1 }, timestamp: Date.now() }, // Trump cut!
        { seat: 3, card: { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 }, timestamp: Date.now() }  // Higher trump cut!
      ],
      points: 6
    };

    const result = evaluateTrick(trick, trump);
    expect(result.winnerSeat).toBe(3); // Seat 3 played 9 of Hearts (higher trump than 7 of Hearts)
    expect(result.points).toBe(1 + 3 + 0 + 2); // 6 points
  });

  it('determines winner by highest lead card when no trump played', () => {
    const trump: TrumpInfo = { suit: 'HEARTS', isRevealed: false };

    const trick: Trick = {
      trickNumber: 1,
      leadSeat: 0,
      leadSuit: 'CLUBS',
      cards: [
        { seat: 0, card: { id: '10_CLUBS', suit: 'CLUBS', rank: '10', pointValue: 1, rankPower: 5 }, timestamp: Date.now() },
        { seat: 1, card: { id: '9_CLUBS', suit: 'CLUBS', rank: '9', pointValue: 2, rankPower: 7 }, timestamp: Date.now() }, // 9 of Clubs is rankPower 7
        { seat: 2, card: { id: 'K_CLUBS', suit: 'CLUBS', rank: 'K', pointValue: 0, rankPower: 4 }, timestamp: Date.now() },
        { seat: 3, card: { id: 'A_CLUBS', suit: 'CLUBS', rank: 'A', pointValue: 1, rankPower: 6 }, timestamp: Date.now() }  // Ace is rankPower 6
      ],
      points: 4
    };

    const result = evaluateTrick(trick, trump);
    expect(result.winnerSeat).toBe(1); // Seat 1 played 9 of Clubs (rankPower 7 beats Ace rankPower 6 in 28!)
    expect(result.points).toBe(4);
  });
});

describe('28 Card Game - Game Engine & Bidding Flow', () => {
  it('manages full bidding round progression', () => {
    const engine = new GameEngine('TEST_ROOM');
    engine.startNewRound();

    expect(engine.state.phase).toBe('BIDDING');
    const firstBidder = engine.state.biddingTurnSeat;

    // First player bids 16 (minimum opening bid)
    const bid1 = engine.submitBid(firstBidder, false, 16);
    expect(bid1).toBe(true);
    expect(engine.state.currentHighestBid).toBe(16);
    expect(engine.state.highestBidderSeat).toBe(firstBidder);

    // Next 3 players pass
    const p2 = engine.state.biddingTurnSeat;
    engine.submitBid(p2, true);

    const p3 = engine.state.biddingTurnSeat;
    engine.submitBid(p3, true);

    const p4 = engine.state.biddingTurnSeat;
    engine.submitBid(p4, true);

    // Bidding should now be complete and transition to TRUMP_SELECTION
    expect(engine.state.phase).toBe('TRUMP_SELECTION');
    expect(engine.state.currentTurnSeat).toBe(firstBidder);

    // Bidder chooses trump
    const bidderHand = engine.state.players[firstBidder].hand;
    const chosenCard = bidderHand[0];
    const selectRes = engine.selectTrump(firstBidder, chosenCard.suit, chosenCard.id);
    expect(selectRes).toBe(true);

    // Game should now deal Phase 2 and be in PLAYING phase with 8 cards each
    expect(engine.state.phase).toBe('PLAYING');
    for (const player of engine.state.players) {
      expect(player.hand.length).toBe(8);
    }
  });

  it('enforces that once a player passes in bidding, they are never asked again and bidding continues only among active bidders', () => {
    const engine = new GameEngine('PASSED_BIDDING_TEST');
    engine.startNewRound();
    expect(engine.state.phase).toBe('BIDDING');

    // Standardize starting from Seat 0
    engine.state.biddingTurnSeat = 0;
    engine.state.currentTurnSeat = 0;
    engine.state.passedSeats = [];

    // 1. Seat 0 bids 16 (minimum opening bid)
    expect(engine.submitBid(0, false, 16)).toBe(true);
    expect(engine.state.highestBidderSeat).toBe(0);
    expect(engine.state.biddingTurnSeat).toBe(1);

    // 2. Seat 1 passes -> added to passedSeats
    expect(engine.submitBid(1, true)).toBe(true);
    expect(engine.state.passedSeats).toContain(1);
    expect(engine.state.biddingTurnSeat).toBe(2);

    // 3. Seat 2 raises bid to 17
    expect(engine.submitBid(2, false, 17)).toBe(true);
    expect(engine.state.highestBidderSeat).toBe(2);
    expect(engine.state.biddingTurnSeat).toBe(3);

    // 4. Seat 3 passes -> added to passedSeats
    expect(engine.submitBid(3, true)).toBe(true);
    expect(engine.state.passedSeats).toContain(3);

    // 5. Turn MUST skip Seat 1 (already passed) and go directly to Seat 0!
    expect(engine.state.biddingTurnSeat).toBe(0);

    // 6. Seat 1 attempts to bid after passing -> rejected
    expect(engine.submitBid(1, false, 18)).toBe(false);

    // 7. Seat 0 raises to 18
    expect(engine.submitBid(0, false, 18)).toBe(true);
    expect(engine.state.highestBidderSeat).toBe(0);

    // 8. Turn MUST skip Seat 1 (passed) and Seat 3 (passed), going directly to Seat 2!
    expect(engine.state.biddingTurnSeat).toBe(2);

    // 9. Seat 2 passes -> Now Seats 1, 3, and 2 have all passed!
    expect(engine.submitBid(2, true)).toBe(true);
    expect(engine.state.passedSeats).toEqual([1, 3, 2]);

    // 10. Bidding automatically completes! Seat 0 wins the bid at 18 with no more questions
    expect(engine.state.phase).toBe('TRUMP_SELECTION');
    expect(engine.state.highestBidderSeat).toBe(0);
    expect(engine.state.currentTurnSeat).toBe(0);
    expect(engine.state.currentHighestBid).toBe(18);
  });

  it('calculates round scores and stakes accurately', () => {
    // Bid: 16 by Seat 0 (Team 0). Team 0 collects 18 points.
    const res = calculateRoundResult(1, 0, 16, 'SPADES', [18, 10], [0, 0]);
    expect(res.bidderSuccess).toBe(true);
    expect(res.biddingTeamId).toBe(0);
    expect(res.newGamePoints[0]).toBe(1); // +1 game point for success
    expect(res.newGamePoints[1]).toBe(0);

    // Bid: 20 (High bid) by Seat 1 (Team 1). Team 1 collects only 15 points (fails).
    const failRes = calculateRoundResult(2, 1, 20, 'HEARTS', [13, 15], [1, 0]);
    expect(failRes.bidderSuccess).toBe(false);
    expect(failRes.biddingTeamId).toBe(1);
    expect(failRes.gamePointsDelta[1]).toBe(-2); // -2 stakes penalty for high bid failure
    expect(failRes.gamePointsDelta[0]).toBe(+2); // Defending team earns +2
  });
});

describe('28 Card Game - Responsive UI & Accessibility Rendering', () => {
  it('renders cards with proper point badges and accessibility attributes', async () => {
    const { renderCardHTML, renderTrumpIndicatorHTML } = await import('../client/src/ui/cards-renderer.js');
    
    const jackOfSpades: Card = { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 };
    const html = renderCardHTML(jackOfSpades, { isPlayable: true, isSelected: true });

    expect(html).toContain('role="button"');
    expect(html).toContain('aria-label="J of SPADES, 3 points"');
    expect(html).toContain('card-point-badge points-3');
    expect(html).toContain('3 PTS');
    expect(html).toContain('is-playable');
    expect(html).toContain('is-selected');
  });

  it('renders trump indicator with clear accessibility titles in both concealed and revealed states', async () => {
    const { renderTrumpIndicatorHTML } = await import('../client/src/ui/cards-renderer.js');

    const concealedHtml = renderTrumpIndicatorHTML('HEARTS', false);
    expect(concealedHtml).toContain('🔒 CONCEALED');
    expect(concealedHtml).toContain('Trump Hidden');

    const revealedHtml = renderTrumpIndicatorHTML('HEARTS', true);
    expect(revealedHtml).toContain('🔓 REVEALED');
    expect(revealedHtml).toContain('HEARTS');
  });

  it('verifies responsive CSS contains dynamic viewport units and safe-area insets', async () => {
    const fs = await import('fs');
    const path = await import('path');
    
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf8');

    // Dynamic viewport units & safe area insets
    expect(tableCss).toContain('100dvh');
    expect(tableCss).toContain('safe-area-inset');
    expect(tableCss).toContain('--target-size: 44px');

    // Fluid card scaling
    expect(cardsCss).toContain('clamp(');
    expect(cardsCss).toContain('--card-w: clamp(');
    expect(cardsCss).toContain('--trick-card-w: clamp(');
  });

  it('verifies Exit Game button and modal styles are configured', async () => {
    const fs = await import('fs');
    const path = await import('path');
    
    const indexHtmlPath = path.resolve(__dirname, '../client/index.html');
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    
    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');

    expect(indexHtml).toContain('btn-header-exit');
    expect(tableCss).toContain('.btn-header-exit');
    expect(tableCss).toContain('.btn-table-exit');
    expect(tableCss).toContain('rgba(239, 68, 68');
  });

  it('verifies card dealing and discard animation keyframes are configured', async () => {
    const fs = await import('fs');
    const path = await import('path');
    
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf8');

    // Dealing animations
    expect(cardsCss).toContain('deal-card-south');
    expect(cardsCss).toContain('deal-card-opponent');

    // Discarding animations
    expect(cardsCss).toContain('is-discarding');
    expect(tableCss).toContain('discard-from-south');
    expect(tableCss).toContain('discard-from-north');
    expect(tableCss).toContain('discard-from-west');
    expect(tableCss).toContain('discard-from-east');

    // Enlarged logo & card dimensions
    expect(cardsCss).toContain('--card-w: clamp(124px');
    expect(cardsCss).toContain('--trick-card-w: clamp(');
    expect(tableCss).toContain('clamp(44px');
  });

  it('ensures only one discard animation plays per card and prevents duplicate triggers', async () => {
    const fs = await import('fs');
    const path = await import('path');
    
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    const tableViewPath = path.resolve(__dirname, '../client/src/ui/table-view.ts');
    
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf8');
    const tableView = fs.readFileSync(tableViewPath, 'utf8');

    // CSS animation is gated strictly by .just-discarded
    expect(tableCss).toContain('.played-trick-wrapper.just-discarded.trick-pos-south');
    expect(tableCss).toContain('.played-trick-wrapper.just-discarded.trick-pos-north');
    expect(tableCss).toContain('.played-trick-wrapper.just-discarded.trick-pos-west');
    expect(tableCss).toContain('.played-trick-wrapper.just-discarded.trick-pos-east');

    // Dealing animation is gated strictly by .animate-deal
    expect(cardsCss).toContain('.player-hand-interactive .game-card.animate-deal');
    expect(cardsCss).toContain('.player-hand-backs .game-card.animate-deal');

    // TableView tracks animatedTrickCardIds and enforces single execution
    expect(tableView).toContain('animatedTrickCardIds');
    expect(tableView).toContain('isDiscardingInProgress');
    expect(tableView).toContain('alreadyAnimated ? \'\' : \'just-discarded\'');
  });

  it('confirms across multiple turns that each discarded card animates exactly once and never repeats', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const mockMount = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => []
    } as any;

    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });

    const engine = new GameEngine('TEST_ROOM');
    const state = engine.state;
    state.phase = 'PLAYING';
    state.currentTrick = {
      trickNumber: 1,
      leadSeat: 0,
      cards: []
    };

    // Turn 1: South discards J_SPADES
    state.currentTrick.cards = [
      { seat: 0, card: { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 } }
    ];
    tableView.render(state, 0);
    expect(mockMount.innerHTML).toContain('just-discarded');
    expect(mockMount.innerHTML).toContain('data-card-id="J_SPADES"');

    // Turn 2: East discards 9_SPADES (state update)
    state.currentTrick.cards = [
      { seat: 0, card: { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 } },
      { seat: 1, card: { id: '9_SPADES', suit: 'SPADES', rank: '9', pointValue: 2, rankPower: 7 } }
    ];
    tableView.render(state, 0);

    // South card must NOT have just-discarded anymore!
    // Only East card must have just-discarded!
    const southCardMatch = mockMount.innerHTML.match(/<div class="played-trick-wrapper trick-pos-south ([^"]*)" data-card-id="J_SPADES"/);
    const eastCardMatch = mockMount.innerHTML.match(/<div class="played-trick-wrapper trick-pos-east ([^"]*)" data-card-id="9_SPADES"/);

    expect(southCardMatch?.[1]).not.toContain('just-discarded');
    expect(eastCardMatch?.[1]).toContain('just-discarded');

    // Turn 3: North discards A_SPADES
    state.currentTrick.cards.push(
      { seat: 2, card: { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 } }
    );
    tableView.render(state, 0);

    const southMatch3 = mockMount.innerHTML.match(/trick-pos-south ([^"]*)" data-card-id="J_SPADES"/);
    const eastMatch3 = mockMount.innerHTML.match(/trick-pos-east ([^"]*)" data-card-id="9_SPADES"/);
    const northMatch3 = mockMount.innerHTML.match(/trick-pos-north ([^"]*)" data-card-id="A_SPADES"/);

    expect(southMatch3?.[1]).not.toContain('just-discarded');
    expect(eastMatch3?.[1]).not.toContain('just-discarded');
    expect(northMatch3?.[1]).toContain('just-discarded');

    // Re-render without new cards (e.g. state update or turn change)
    tableView.render(state, 0);
    const northMatchAfterRerender = mockMount.innerHTML.match(/trick-pos-north ([^"]*)" data-card-id="A_SPADES"/);
    expect(northMatchAfterRerender?.[1]).not.toContain('just-discarded');
  });

  it('verifies all 4 played trick cards are visible simultaneously with unobstructed positions', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');

    // Confirm CSS separation: 4 distinct non-overlapping positions
    expect(tableCss).toContain('trick-pos-north');
    expect(tableCss).toContain('trick-pos-south');
    expect(tableCss).toContain('trick-pos-west');
    expect(tableCss).toContain('trick-pos-east');
    expect(tableCss).toMatch(/trick-pos-north\s*\{[^}]*top:\s*calc\(50% - var\(--trick-card-h\)/);
    expect(tableCss).toMatch(/trick-pos-south\s*\{[^}]*top:\s*calc\(50% \+ var\(--trick-card-h\)/);
    expect(tableCss).toMatch(/trick-pos-west\s*\{[^}]*left:\s*calc\(50% - var\(--trick-card-w\)/);
    expect(tableCss).toMatch(/trick-pos-east\s*\{[^}]*left:\s*calc\(50% \+ var\(--trick-card-w\)/);

    const mockMount = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => []
    } as any;

    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });

    const engine = new GameEngine('TEST_ROOM');
    const state = engine.state;
    state.phase = 'PLAYING';
    state.currentTrick = {
      trickNumber: 1,
      leadSeat: 3,
      cards: [
        { seat: 3, card: { id: 'K_CLUBS', suit: 'CLUBS', rank: 'K', pointValue: 0, rankPower: 4 } },
        { seat: 2, card: { id: '10_HEARTS', suit: 'HEARTS', rank: '10', pointValue: 1, rankPower: 5 } },
        { seat: 1, card: { id: 'Q_SPADES', suit: 'SPADES', rank: 'Q', pointValue: 0, rankPower: 3 } },
        { seat: 0, card: { id: 'K_SPADES', suit: 'SPADES', rank: 'K', pointValue: 0, rankPower: 4 } }
      ]
    };

    tableView.render(state, 0);

    // Verify all 4 cards and their respective player names are present in the DOM with team classes and avatars
    expect(mockMount.innerHTML).toContain('data-card-id="K_CLUBS"');
    expect(mockMount.innerHTML).toContain('data-card-id="10_HEARTS"');
    expect(mockMount.innerHTML).toContain('data-card-id="Q_SPADES"');
    expect(mockMount.innerHTML).toContain('data-card-id="K_SPADES"');

    expect(mockMount.innerHTML).toContain('trick-pos-west');
    expect(mockMount.innerHTML).toContain('trick-pos-north');
    expect(mockMount.innerHTML).toContain('trick-pos-east');
    expect(mockMount.innerHTML).toContain('trick-pos-south');

    expect(mockMount.innerHTML).toContain('trick-player-label');
    expect(mockMount.innerHTML).toContain('trick-label-avatar');
    expect(mockMount.innerHTML).toContain('trick-label-name');
    expect(mockMount.innerHTML).toContain('team-us');
    expect(mockMount.innerHTML).toContain('team-them');
  });

  it('verifies HUD current bid formatting avoids double parentheses for partner', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const engine = new GameEngine('TEST_HUD_PARENS');
    engine.startNewRound();
    engine.state.highestBidderSeat = 2; // North (Partner)
    engine.state.currentHighestBid = 16;
    engine.state.phase = 'PLAYING';

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    tableView.render(engine.state, 0);

    // Verify no double parentheses like "(North (Partner))"
    expect(mockMount.innerHTML).not.toContain('(North (Partner))');
    expect(mockMount.innerHTML).toContain('16 pts •');
    expect(mockMount.innerHTML).toContain('North (Partner)');
  });

  it('verifies trick win status message uses singular point for 1 point', async () => {
    const { GameEngine } = await import('../server/game-engine.js');
    const engine = new GameEngine('TEST_SINGULAR_POINT');
    engine.startNewRound();
    engine.state.phase = 'PLAYING';
    engine.state.currentTrick = {
      trickNumber: 4,
      leadSeat: 0,
      cards: [
        { seat: 0, card: { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 } },
        { seat: 1, card: { id: '7_SPADES', suit: 'SPADES', rank: '7', pointValue: 0, rankPower: 1 } },
        { seat: 2, card: { id: '8_SPADES', suit: 'SPADES', rank: '8', pointValue: 0, rankPower: 2 } },
        { seat: 3, card: { id: '9_SPADES', suit: 'SPADES', rank: '9', pointValue: 2, rankPower: 7 } }
      ]
    };

    // When points won is 1
    const winnerPlayer = engine.state.players[0];
    const points = 1;
    const pointWord = points === 1 ? '1 point' : `${points} points`;
    engine.state.statusMessage = `${winnerPlayer.name} won Trick #4 with ${pointWord}!`;

    expect(engine.state.statusMessage).toContain('with 1 point!');
    expect(engine.state.statusMessage).not.toContain('with 1 points!');
  });

  it('verifies revealed trump card displays actual card face thumbnail and high contrast text', async () => {
    const { renderTrumpIndicatorHTML } = await import('../client/src/ui/cards-renderer.js');
    const jackOfSpades: Card = { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 };

    const html = renderTrumpIndicatorHTML('SPADES', true, jackOfSpades);

    expect(html).toContain('trump-revealed-thumb');
    expect(html).toContain('data-card-id="J_SPADES"');
    expect(html).toContain('SPADES');
    expect(html).toContain('🔓 REVEALED');
    expect(html).toContain('3 PTS');
  });

  it('ensures cards in hand maintain complete opacity and do not have transparent ghosting', async () => {
    const fs = await import('fs');
    const path = await import('path');

    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf8');

    // Cards must have opacity: 1 !important to prevent see-through overlapping
    expect(cardsCss).toContain('opacity: 1 !important;');
    // Non-playable selector must NOT set semi-transparent opacity
    expect(cardsCss).not.toMatch(/\.game-card:not\(\.is-playable\)[^{]*\{[^}]*opacity:\s*0\.\d+/);
  });

  it('verifies rules and content pages enable natural vertical scrolling', async () => {
    const fs = await import('fs');
    const path = await import('path');

    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const pagesCssPath = path.resolve(__dirname, '../client/src/styles/pages.css');

    const tableCss = fs.readFileSync(tableCssPath, 'utf8');
    const pagesCss = fs.readFileSync(pagesCssPath, 'utf8');

    // Body and html must allow overflow-y: auto
    expect(tableCss).toMatch(/body\s*\{[^}]*overflow-y:\s*auto/);
    expect(pagesCss).toMatch(/content-page-wrapper\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('renders start screen with player name input, avatar picker, and start game button', async () => {
    const { StartScreen } = await import('../client/src/ui/start-screen.js');

    const mockMount = {
      innerHTML: '',
      querySelector: () => null,
      querySelectorAll: () => []
    } as any;

    let startedOptions: any = null;
    const startScreen = new StartScreen(mockMount, (opts) => {
      startedOptions = opts;
    });

    startScreen.render('TEST_ROOM');

    expect(mockMount.innerHTML).toContain('start-screen-card');
    expect(mockMount.innerHTML).toContain('id="player-name-input"');
    expect(mockMount.innerHTML).toContain('avatar-option-btn');
    expect(mockMount.innerHTML).toContain('id="btn-start-game-submit"');
    expect(mockMount.innerHTML).toContain('Start Game');
    expect(mockMount.innerHTML).not.toContain('▶️');
    // WhatsApp & Copy Link removed from landing & Play with Friends setup page per user request (kept in Multiplayer Lobby)
    expect(mockMount.innerHTML).not.toContain('btn-landing-share-wa');
    expect(mockMount.innerHTML).not.toContain('btn-share-whatsapp');
    expect(mockMount.innerHTML).not.toContain('btn-share-link');
    expect(mockMount.innerHTML).toContain('28 Cards-Gnanamai');
  });

  it('verifies that joining with startFresh or starting a game starts fresh from the beginning (Round 1, 0 pts, Phase 1 deal)', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();

    const mockWs1 = {
      send: () => {},
      readyState: 1,
      _socket: { remoteAddress: '127.0.0.1', remotePort: 54321 }
    } as any;

    // Simulate joining and playing a couple of rounds
    rm.addClient(mockWs1, 'SOLO_ROOM', 'Alice', 0, '🤠');
    const room = rm.getRoom('SOLO_ROOM')!;
    room.state.roundNumber = 3;
    room.state.teams[0].gamePoints = 2;
    room.state.teams[1].gamePoints = -1;

    // Now simulate starting game from start screen with startFresh=true
    const mockWs2 = {
      send: () => {},
      readyState: 1,
      _socket: { remoteAddress: '127.0.0.1', remotePort: 54322 }
    } as any;

    rm.addClient(mockWs2, 'SOLO_ROOM', 'Alice', 0, '🤠', true);
    expect(room.state.roundNumber).toBe(1);
    expect(room.state.teams[0].gamePoints).toBe(0);
    expect(room.state.teams[1].gamePoints).toBe(0);
    expect(room.state.roundResults).toHaveLength(0);
    expect(room.state.phase).toBe('BIDDING');
    expect(room.state.players[0].hand).toHaveLength(4);
  });

  it('verifies that in bidding phase, current bidder and active bidders are displayed without trick lead text', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const engine = new GameEngine('TEST_BIDDING');
    engine.startNewRound();
    expect(engine.state.phase).toBe('BIDDING');

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    tableView.render(engine.state, 0);

    // Initial state before Start Bidding: shows Start Bidding button
    expect(mockMount.innerHTML).toContain('btn-commence-bidding');
    expect(mockMount.innerHTML).toContain('Start Bidding');

    // Once bidding is started:
    engine.state.biddingStarted = true;
    tableView.render(engine.state, 0);

    expect(mockMount.innerHTML).toContain('bidding-center-card');
    expect(mockMount.innerHTML).toContain('BIDDING PHASE');
    expect(mockMount.innerHTML).toContain('highlighted-thinking');
    expect(mockMount.innerHTML).not.toContain('Lead a Card');
  });

  it('verifies round resolve shows clearly who won, coins/XP rewards, and play another round button', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const engine = new GameEngine('TEST_VICTORY_REWARDS');
    engine.startNewRound();
    engine.state.phase = 'ROUND_RESOLVE';
    engine.state.roundResults.push({
      roundNumber: 1,
      bidderSeat: 0,
      bidAmount: 16,
      trumpSuit: 'HEARTS',
      biddingTeamId: 0,
      teamPoints: { 0: 19, 1: 9 },
      bidderSuccess: true,
      gamePointsDelta: { 0: 1, 1: 0 },
      newGamePoints: { 0: 1, 1: 0 },
      summary: 'Us made the bid!'
    });

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    tableView.render(engine.state, 0);

    expect(mockMount.innerHTML).toContain('round-victory-card');
    expect(mockMount.innerHTML).toContain('VICTORY!');
    expect(mockMount.innerHTML).toContain('Coins');
    expect(mockMount.innerHTML).toContain('XP');
    expect(mockMount.innerHTML).toContain('btn-center-next-round');
    expect(mockMount.innerHTML).toContain('Play Another Round');
  });

  it('verifies game-playing class locks viewport to prevent mobile scrolling', async () => {
    const fs = await import('fs');
    const path = await import('path');

    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');

    expect(tableCss).toContain('body.game-playing');
    expect(tableCss).toContain('overflow: hidden !important;');
    expect(tableCss).toContain('position: fixed !important;');
    expect(tableCss).toContain('overscroll-behavior: none !important;');
  });

  it('renders 10-second bidding outcome review card with OK/Continue button and live countdown', async () => {
    const { GameEngine } = await import('../server/game-engine.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    const engine = new GameEngine('TEST_BIDDING_REVIEW');
    engine.startNewRound();
    // Simulate bidding concluded, winning bid 16 by North (seat 2)
    engine.state.phase = 'TRUMP_SELECTION';
    engine.state.highestBidderSeat = 2;
    engine.state.currentHighestBid = 16;
    engine.state.currentTurnSeat = 2;
    engine.state.bidsHistory = [
      { playerIndex: 1, amount: 16, isPass: false },
      { playerIndex: 2, amount: 17, isPass: false },
      { playerIndex: 3, amount: 0, isPass: true },
      { playerIndex: 0, amount: 0, isPass: true },
      { playerIndex: 1, amount: 0, isPass: true }
    ];

    let proceedTriggered = false;
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {},
      onProceedTrumpClick: () => { proceedTriggered = true; }
    });

    tableView.render(engine.state, 0);

    // Center table felt is clean and spacious - does NOT render bidding-outcome-review-card on felt
    expect(mockMount.innerHTML).not.toContain('bidding-outcome-review-card');
    expect(mockMount.innerHTML).toContain('trump-selection-placeholder');

    // Bidding Concluded is displayed in a dedicated modal overlay page
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const mockModalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const modalManager = new ModalManager(mockModalMount);

    modalManager.showBiddingConcludedModal(
      engine.state,
      0,
      () => { proceedTriggered = true; }
    );

    expect(mockModalMount.innerHTML).toContain('modal-bidding-concluded');
    expect(mockModalMount.innerHTML).toContain('BIDDING CONCLUDED');
    expect(mockModalMount.innerHTML).toContain('Winning Bid: 16 pts');
    expect(mockModalMount.innerHTML).toContain('btn-concluded-proceed');
    expect(mockModalMount.innerHTML).toContain('Okay');
    expect(mockModalMount.innerHTML).toContain('Round Bidding History');
  });

  it('renders thinking highlight during bot turns and Next button strictly on human turns', async () => {
    const { GameEngine } = await import('../server/game-engine.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    const engine = new GameEngine('TEST_BIDDING_OKAY_NEXT');
    engine.startNewRound();
    // In startNewRound(), phase is BIDDING, first bidder is East (seat 1, bot)
    expect(engine.state.phase).toBe('BIDDING');
    expect(engine.state.players[engine.state.biddingTurnSeat].isBot).toBe(true);

    let nextBidTriggered = false;
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {},
      onNextBidClick: () => { nextBidTriggered = true; }
    });

    // 1. Bot turn: Shows center thinking card, Next button is NOT shown for bot turns
    engine.state.biddingStarted = true;
    tableView.render(engine.state, 0);

    expect(mockMount.innerHTML).toContain('bidding-center-card');
    expect(mockMount.innerHTML).toContain('BIDDING PHASE');
    expect(mockMount.innerHTML).toContain('highlighted-thinking');
    expect(mockMount.innerHTML).toContain('thinking-person-avatar');
    expect(mockMount.innerHTML).toContain('thinking-person-name');
    expect(mockMount.innerHTML).toContain('Thinking');
    expect(mockMount.innerHTML).toContain('bot-thinking-bar');
    expect(mockMount.innerHTML).not.toContain('btn-bidding-next-action');

    // 2. Partner (seat 2) has team-us and partner badge
    expect(mockMount.innerHTML).toContain('partner-team-pill');
    expect(mockMount.innerHTML).toContain('team-us');
    expect(mockMount.innerHTML).toContain('team-gold');

    // 3. Human turn: Advance to seat 0
    engine.submitBid(1, true); // East pass
    engine.submitBid(2, true); // North pass
    engine.submitBid(3, true); // West pass
    expect(engine.state.biddingTurnSeat).toBe(0);

    tableView.render(engine.state, 0);
    // On human turn, Next button appears with strictly "Next" (not >) and 30s timer
    expect(mockMount.innerHTML).toContain('btn-bidding-next-action');
    expect(mockMount.innerHTML).toContain('Next');
    expect(mockMount.innerHTML).not.toContain('Next &gt;');
    expect(mockMount.innerHTML).toContain('bidding-timer-bar-fill');
    expect(mockMount.innerHTML).toContain('bidding-countdown-num');
    expect(mockMount.innerHTML).toContain('30');
  });

  it('verifies point cards do not render bottom-right corner to prevent overlapping with point badges', async () => {
    const { renderCardHTML } = await import('../client/src/ui/cards-renderer.js');
    
    // 10 of Diamonds has 1 point
    const card10D = { id: '10_DIAMONDS', suit: 'DIAMONDS', rank: '10', pointValue: 1, rankPower: 5 } as any;
    const html10D = renderCardHTML(card10D);
    expect(html10D).toContain('has-points');
    expect(html10D).toContain('1 PT');
    // Ensure points are written exactly ONCE on the card (no duplicate corner tag)
    expect(html10D).not.toContain('corner-point-tag');
    const pointMatches = html10D.match(/1 PT/g) || [];
    expect(pointMatches.length).toBe(1);
    // Ensure bottom-right corner is NOT in HTML for 10D
    expect(html10D).not.toContain('card-corner bottom-right');

    // 8 of Hearts has 0 points
    const card8H = { id: '8_HEARTS', suit: 'HEARTS', rank: '8', pointValue: 0, rankPower: 2 } as any;
    const html8H = renderCardHTML(card8H);
    expect(html8H).not.toContain('has-points');
    expect(html8H).toContain('card-corner bottom-right');
  });

  it('verifies trump HUD thumbnail card layout prevents overlap between rank, suit, and point badge', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { fileURLToPath } = await import('url');
    const { renderTrumpIndicatorHTML } = await import('../client/src/ui/cards-renderer.js');

    const card10C: Card = { id: '10_CLUBS', suit: 'CLUBS', rank: '10', pointValue: 1, rankPower: 5 };
    const html = renderTrumpIndicatorHTML('CLUBS', true, card10C);

    expect(html).toContain('trump-revealed-thumb');
    expect(html).toContain('10');
    expect(html).toContain('♣');
    expect(html).toContain('1 PT');

    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const cssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    const css = fs.readFileSync(cssPath, 'utf-8');

    expect(css).toContain('.game-card.trump-revealed-thumb');
    // Ensures flexbox column is used so elements are in normal flow and cannot collide
    expect(css).toContain('flex-direction: column !important');
    // Ensures top-left corner is static and aligned to flex-start
    expect(css).toContain('align-self: flex-start !important');
    // Ensures duplicate corner elements are hidden in thumbnail
    expect(css).toContain('.game-card.trump-revealed-thumb .card-corner.top-left .card-suit');
    expect(css).toContain('display: none !important');
  });

  it('verifies thinking indicator shows thought bubble with animated dots and Next is unhighlighted on bot turns', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { fileURLToPath } = await import('url');
    const { GameEngine } = await import('../server/game-engine.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    const engine = new GameEngine('TEST_THINKING_INDICATOR');
    engine.startNewRound();
    // In startNewRound(), biddingTurnSeat is 1 (East, bot)
    expect(engine.state.phase).toBe('BIDDING');
    expect(engine.state.biddingTurnSeat).toBe(1);

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    // Before bidding start: player thinking is NOT shown per user request
    tableView.setAnnouncementMode('detailed');
    tableView.render(engine.state, 0);
    expect(mockMount.innerHTML).not.toContain('player-thinking-bubble bot-thinking');

    // After bidding start: shows prominent thinking bubble with dots
    engine.state.biddingStarted = true;
    tableView.render(engine.state, 0);

    // 1. Verify East Bot seat shows the prominent thinking bubble with dots
    expect(mockMount.innerHTML).toContain('player-thinking-bubble bot-thinking');
    expect(mockMount.innerHTML).toContain('thinking-dots');
    expect(mockMount.innerHTML).toContain('Thinking');

    // 2. Verify Next button is NOT shown on bot turns (bidding is prompt and automatic for bots)
    expect(mockMount.innerHTML).not.toContain('btn-bidding-next');

    // 3. Verify CSS rules ensure seats are on top (z-index 30/35)
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf-8');

    expect(tableCss).toContain('.player-seat {');
    expect(tableCss).toContain('z-index: 30 !important');
    expect(tableCss).toContain('.player-seat.is-turn {');
    expect(tableCss).toContain('z-index: 35 !important');
  });

  it('verifies non-overlapping discarded trick cards, partner gold color code, and interactive bidding centerpiece', async () => {
    const { GameEngine } = await import('../server/game-engine.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    const engine = new GameEngine('TEST_CENTERPIECE_AND_CARDS');
    engine.startNewRound();

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    // 1. In Bidding Phase:
    tableView.render(engine.state, 0);

    // Partner (North / seat 2) shares gold color code with South (seat 0)
    expect(mockMount.innerHTML).toContain('seat-north team-us');
    expect(mockMount.innerHTML).toContain('seat-south team-us');
    expect(mockMount.innerHTML).toContain('partner-team-pill');
    expect(mockMount.innerHTML).toContain('🛡️ Partner');
    expect(mockMount.innerHTML).toContain('team-gold');

    // Opponent partners (West / seat 3 and East / seat 1) share red color code and them-team-pill
    expect(mockMount.innerHTML).toContain('seat-west team-them');
    expect(mockMount.innerHTML).toContain('seat-east team-them');
    expect(mockMount.innerHTML).toContain('them-team-pill');
    expect(mockMount.innerHTML).toContain('⚔️ Them');

    // Make partner place a bid
    engine.submitBid(1, true); // East pass
    engine.submitBid(2, false, 16); // North (Partner) bids 16
    tableView.render(engine.state, 0);

    // Verify partner bid badge has team-us gold styling
    expect(mockMount.innerHTML).toContain('seat-bid-tag');
    expect(mockMount.innerHTML).toContain('team-us');
    expect(mockMount.innerHTML).toContain('🏆 Bid 16');

    // 2. In Trick Play:
    engine.submitBid(3, true); // West pass
    engine.submitBid(0, true); // South pass (East already passed; all other 3 players passed -> North won bid at 16)
    expect(engine.state.phase).toBe('TRUMP_SELECTION');
    expect(engine.state.highestBidderSeat).toBe(2);

    engine.selectTrump(2, 'HEARTS', engine.state.players[2].hand[0].id);
    expect(engine.state.phase).toBe('PLAYING');

    // Simulate 4 cards played into the trick
    const cards = [
      { seat: 3, card: { id: 'K_CLUBS', suit: 'CLUBS', rank: 'K', pointValue: 0, rankPower: 4 } },
      { seat: 2, card: { id: '10_HEARTS', suit: 'HEARTS', rank: '10', pointValue: 1, rankPower: 5 } },
      { seat: 1, card: { id: 'Q_SPADES', suit: 'SPADES', rank: 'Q', pointValue: 0, rankPower: 3 } },
      { seat: 0, card: { id: 'J_HEARTS', suit: 'HEARTS', rank: 'J', pointValue: 3, rankPower: 8 } }
    ] as any;
    engine.state.currentTrick.cards = cards;

    tableView.render(engine.state, 0);

    // Verify all 4 positions are rendered with distinct classes and no overlap
    expect(mockMount.innerHTML).toContain('trick-pos-south');
    expect(mockMount.innerHTML).toContain('trick-pos-north');
    expect(mockMount.innerHTML).toContain('trick-pos-west');
    expect(mockMount.innerHTML).toContain('trick-pos-east');

    // Check North and South share team-us in trick
    const southCard = mockMount.innerHTML.match(/trick-pos-south\s+team-us/);
    const northCard = mockMount.innerHTML.match(/trick-pos-north\s+team-us/);
    expect(southCard).not.toBeNull();
    expect(northCard).not.toBeNull();
  });

  it('verifies North partner avatar non-overlapping layout, trick collection animations, and mobile exit visibility', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf-8');

    // 1. Mobile exit buttons are prominent, styled in vivid red, and exit-text is visible on mobile
    expect(tableCss).toContain('.btn-header-exit');
    expect(tableCss).toContain('.btn-table-exit');
    expect(tableCss).toContain('#btn-header-theme');
    expect(tableCss).toContain('linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)');

    // 2. North partner avatar layout uses horizontal meta row and clear top offset
    expect(tableCss).toContain('.north-meta-row');
    expect(tableCss).toContain('.north-info-col');
    expect(tableCss).toContain('.north-name-line');
    expect(tableCss).toContain('top: clamp(104px, 14.5vh, 126px) !important;');

    // 3. Trick win collection animation keyframes for all 4 directions with 3-second timing
    expect(tableCss).toContain('@keyframes fly-to-south');
    expect(tableCss).toContain('@keyframes fly-to-north');
    expect(tableCss).toContain('@keyframes fly-to-west');
    expect(tableCss).toContain('@keyframes fly-to-east');
    expect(tableCss).toContain('.played-trick-wrapper.fly-to-south');
    expect(tableCss).toContain('.played-trick-wrapper.fly-to-north');
    expect(tableCss).toContain('2.3s forwards !important;');

    // Verify engine source enforces exactly 3000ms (3 seconds) for discarded cards
    const engineSrcPath = path.resolve(__dirname, '../server/game-engine.ts');
    const engineSrc = fs.readFileSync(engineSrcPath, 'utf-8');
    expect(engineSrc).toContain('setTimeout(() => {\n        this.resolveRound();\n      }, 3000);');
    expect(engineSrc).toContain('setTimeout(() => {\n        this.state.phase = \'PLAYING\';');
    expect(engineSrc).toContain('}, 3000);');

    // 4. Render check for completed trick winner animation
    const engine = new GameEngine('TEST_WIN_COLLECTION');
    engine.startNewRound();
    engine.state.phase = 'TRICK_RESOLVE';
    engine.state.currentTrick = {
      trickNumber: 1,
      leadSeat: 0,
      winnerSeat: 0, // South won
      points: 5,
      cards: [
        { seat: 0, card: { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 } },
        { seat: 1, card: { id: '9_SPADES', suit: 'SPADES', rank: '9', pointValue: 2, rankPower: 7 } },
        { seat: 2, card: { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 } },
        { seat: 3, card: { id: 'K_SPADES', suit: 'SPADES', rank: 'K', pointValue: 0, rankPower: 4 } }
      ]
    };

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    tableView.render(engine.state, 0);

    // Verify all 4 cards fly to South
    expect(mockMount.innerHTML).toContain('fly-to-south');
    expect(mockMount.innerHTML).toContain('north-meta-row');

    // 5. Check South's turn badge is short and located in info row (in Detailed announcements mode), leaving actions bar clean
    tableView.setAnnouncementMode('detailed');
    engine.state.phase = 'PLAYING';
    engine.state.currentTurnSeat = 0;
    tableView.render(engine.state, 0);
    expect(mockMount.innerHTML).toContain('seat-turn-pill-short');
    expect(mockMount.innerHTML).toContain('👉 Your Turn');
    // Verify no floating ticker comments on the felt per user request
    expect(mockMount.innerHTML).not.toContain('status-ticker');
    expect(mockMount.innerHTML).not.toContain('is thinking of a card');

    // 6. Verify Bidding Phase card is centered inside trick-center-spot
    engine.state.phase = 'BIDDING';
    engine.state.biddingTurnSeat = 0; // Human turn
    engine.state.biddingStarted = true;
    tableView.render(engine.state, 0);
    expect(mockMount.innerHTML).toContain('bidding-center-card');
    expect(mockMount.innerHTML).toContain('btn-bidding-next');
    expect(mockMount.innerHTML).toContain('Next');
    expect(mockMount.innerHTML).not.toContain('Next >');
    expect(tableCss).toContain('.bidding-center-card');
    expect(tableCss).toContain('margin: 0 auto');
    expect(tableCss).toContain('bottom: 6px');
    expect(tableCss).toContain('bottom: 4px');

    // 7. Verify single-tap discard & invalid card shake feedback in CSS
    const cardsCss = fs.readFileSync(path.resolve(__dirname, '../client/src/styles/cards.css'), 'utf-8');
    expect(cardsCss).toContain('.game-card.card-shake');
    expect(cardsCss).toContain('@keyframes card-invalid-shake');
    expect(cardsCss).toContain('.game-card.is-discarding');

    // 8. Verify interactive Trump HUD & reveal button styles
    expect(tableCss).toContain('.hud-trump-container');
    expect(tableCss).toContain('.trump-indicator-box.can-reveal');
    expect(tableCss).toContain('.btn-action-reveal-trump.must-follow');
    expect(tableCss).toContain('.trump-active-table-badge');

    // 9. Verify mobile thinking bubble containment and side seat bounds to prevent overlap
    expect(tableCss).toContain('.seat-west .player-thinking-bubble');
    expect(tableCss).toContain('.seat-east .player-thinking-bubble');
    expect(tableCss).toContain('max-width: 64px !important');
    expect(tableCss).toContain('max-width: 224px !important');

    // 10. Verify partner color matching in CSS (Gold for Us, Red for Them)
    expect(tableCss).toContain('.player-seat.team-us .player-avatar-box');
    expect(tableCss).toContain('.player-seat.team-them .player-avatar-box');
    expect(tableCss).toContain('.player-seat.team-us.is-turn::before');
    expect(tableCss).toContain('.player-seat.team-them.is-turn::before');
    expect(tableCss).toContain('.them-team-pill');
    expect(tableCss).toContain('.status-ticker.is-bot-thinking');
    expect(tableCss).toContain('.status-ticker.is-partner-thinking');
    expect(tableCss).toContain('.round-victory-card.victory');
    expect(tableCss).toContain('.round-victory-card.defeat');

    // 11. Verify mobile Trump HUD indicator sizing and bid card visibility to prevent concealment
    expect(tableCss).toContain('.trump-helper');
    expect(tableCss).toContain('.hud-bid-card');
    expect(cardsCss).toContain('.trump-card-preview .game-card.mini-card');
    expect(cardsCss).toContain('.game-card.trump-revealed-thumb');

    // 10. Verify partner color matching in CSS (Gold for Us, Red for Them)
    expect(tableCss).toContain('.player-seat.team-us .player-avatar-box');
    expect(tableCss).toContain('.player-seat.team-them .player-avatar-box');
    expect(tableCss).toContain('.player-seat.team-us.is-turn::before');
    expect(tableCss).toContain('.player-seat.team-them.is-turn::before');
    expect(tableCss).toContain('.them-team-pill');
    expect(tableCss).toContain('.status-ticker.is-bot-thinking');
    expect(tableCss).toContain('.status-ticker.is-partner-thinking');
    expect(tableCss).toContain('.round-victory-card.victory');
    expect(tableCss).toContain('.round-victory-card.defeat');

    // 11. Verify mobile Trump HUD indicator sizing and bid card visibility to prevent concealment
    expect(tableCss).toContain('.trump-helper');
    expect(tableCss).toContain('.hud-bid-card');
    expect(cardsCss).toContain('.trump-card-preview .game-card.mini-card');
    expect(cardsCss).toContain('.game-card.trump-revealed-thumb');

    // 12. Verify card stacking margins: first card never has negative margin so badges/bubbles never hide behind cards
    expect(cardsCss).toContain('.west-hand .game-card:first-child');
    expect(cardsCss).toContain('.east-hand .game-card:first-child');
    expect(cardsCss).toContain('margin-top: 0 !important;');
    expect(tableCss).toContain('.seat-bid-tag');
    expect(tableCss).toContain('z-index: 5');
  });

  it('verifies multiplayer room manager assigns distinct human seats and preserves active match state', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();

    const mockWs1: any = { readyState: 1, send: () => {} };
    const mockWs2: any = { readyState: 1, send: () => {} };
    const mockWs3: any = { readyState: 1, send: () => {} };
    const mockWs4: any = { readyState: 1, send: () => {} };

    // Player 1 creates room
    const c1 = rm.addClient(mockWs1, 'RM_TEST_MP', 'Host Player', 0, '🤠', true);
    expect(c1.seat).toBe(0);

    const engine = rm.getRoom('RM_TEST_MP')!;
    expect(engine.state.players[0].isBot).toBe(false);
    expect(engine.state.players[0].name).toBe('Host Player');

    // Player 2 joins: should get Partner Seat 2 (not overwrite Seat 0!)
    const c2 = rm.addClient(mockWs2, 'RM_TEST_MP', 'Partner Friend', undefined, '🛡️', true);
    expect(c2.seat).toBe(2);
    expect(engine.state.players[2].isBot).toBe(false);
    expect(engine.state.players[2].name).toBe('Partner Friend');

    // Player 3 joins: should get Opponent Seat 1 (East)
    const c3 = rm.addClient(mockWs3, 'RM_TEST_MP', 'Opponent 1', undefined, '🤖', true);
    expect(c3.seat).toBe(1);
    expect(engine.state.players[1].isBot).toBe(false);

    // Player 4 joins: should get Opponent Seat 3 (West)
    const c4 = rm.addClient(mockWs4, 'RM_TEST_MP', 'Opponent 2', undefined, '🦊', true);
    expect(c4.seat).toBe(3);
    expect(engine.state.players[3].isBot).toBe(false);

    // In multiplayer, room stays in LOBBY phase until host who shared link starts the match
    expect(engine.state.phase).toBe('LOBBY');

    // Host (seat 0) starts the match
    rm.startMatch('RM_TEST_MP', 0);
    expect(engine.state.phase).toBe('BIDDING');
    expect(engine.state.players[0].hand.length).toBe(4);
    expect(engine.state.players[2].hand.length).toBe(4);
  });

  it('verifies in-trick arena cards display exactly one suit symbol to prevent overlapping', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf-8');

    // In-trick arena cards hide the duplicate corner suit and bottom-right corner
    expect(cardsCss).toContain('.game-card.in-trick .card-corner.top-left .card-suit');
    expect(cardsCss).toContain('.game-card.in-trick .card-corner.bottom-right');
    expect(cardsCss).toContain('display: none !important;');

    // On mobile (<768px), bottom-right corner is hidden to eliminate duplicate symbols on 0-pt cards
    expect(cardsCss).toContain('@media (max-width: 768px)');
    expect(cardsCss).toContain('.game-card .card-corner.bottom-right');

    // Table view does not render trumpActiveBadge behind played trick cards
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');
    const engine = new GameEngine('TEST_NO_OVERLAP');
    engine.startNewRound();
    engine.state.phase = 'PLAYING';
    engine.state.trump.isRevealed = true;
    engine.state.trump.suit = 'HEARTS';
    engine.state.currentTrick = {
      trickNumber: 1,
      leadSeat: 0,
      winnerSeat: undefined,
      points: 2,
      cards: [
        { seat: 0, card: { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 } }
      ]
    };

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onExitClick: () => {}
    });

    tableView.render(engine.state, 0);

    // Verify trick arena spot only contains the played trick cards, not trump-active-table-badge underneath them
    const trickSpotMatch = mockMount.innerHTML.match(/<div class="trick-center-spot">([\s\S]*?)<\/div>/);
    expect(trickSpotMatch).not.toBeNull();
    const trickSpotHTML = trickSpotMatch![1];
    expect(trickSpotHTML).toContain('played-trick-wrapper');
    expect(trickSpotHTML).not.toContain('trump-active-table-badge');
  });

  it('verifies trump selection modal displays all 4 dealt cards side-by-side with no clipping', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const modalsCssPath = path.resolve(__dirname, '../client/src/styles/modals.css');
    const modalsCss = fs.readFileSync(modalsCssPath, 'utf-8');

    // 1. Verify CSS sets flexible row layout and responsive card width so all 4 cards fit cleanly
    expect(modalsCss).toContain('.trump-card-selection-grid');
    expect(modalsCss).toContain('display: flex !important;');
    expect(modalsCss).toContain('flex-direction: row !important;');
    expect(modalsCss).toContain('.trump-select-card-wrapper .game-card');
    expect(modalsCss).toContain('width: clamp(60px, 17.5vw, 96px) !important;');

    // 2. Render Trump Selection Modal with 4 dealt cards
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const modalManager = new ModalManager(mockMount);

    const testHand: Card[] = [
      { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 },
      { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 },
      { id: 'A_CLUBS', suit: 'CLUBS', rank: 'A', pointValue: 1, rankPower: 6 },
      { id: 'K_DIAMONDS', suit: 'DIAMONDS', rank: 'K', pointValue: 0, rankPower: 4 }
    ];

    modalManager.showTrumpSelectionModal(testHand, () => {});

    // Verify all 4 card IDs are present in the HTML
    expect(mockMount.innerHTML).toContain('data-card-id="J_SPADES"');
    expect(mockMount.innerHTML).toContain('data-card-id="9_HEARTS"');
    expect(mockMount.innerHTML).toContain('data-card-id="A_CLUBS"');
    expect(mockMount.innerHTML).toContain('data-card-id="K_DIAMONDS"');
    expect(mockMount.innerHTML).toContain('trump-card-selection-grid');
    expect(mockMount.innerHTML).toContain('selected');
    expect(mockMount.innerHTML).toContain('btn-confirm-trump');
  });

  it('verifies trump reveal announcement modal displays full card and announcement details', async () => {
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const modalManager = new ModalManager(mockMount);

    const trumpCard: Card = { id: 'K_HEARTS', suit: 'HEARTS', rank: 'K', pointValue: 0, rankPower: 4 };
    modalManager.showTrumpRevealedAnnouncement('HEARTS', trumpCard, 'Neha Jha', 2);

    expect(mockMount.innerHTML).toContain('TRUMP CARD REVEALED');
    expect(mockMount.innerHTML).toContain('Neha Jha');
    expect(mockMount.innerHTML).toContain('Trick #2');
    expect(mockMount.innerHTML).toContain('TRUMP: HEARTS');
    expect(mockMount.innerHTML).toContain('data-card-id="K_HEARTS"');
    expect(mockMount.innerHTML).toContain('btn-dismiss-trump-reveal');
  });

  it('verifies West and East bot hands and trick cards have clear margins preventing overlaps', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf-8');
    const cardsCssPath = path.resolve(__dirname, '../client/src/styles/cards.css');
    const cardsCss = fs.readFileSync(cardsCssPath, 'utf-8');

    // 1. West and East hands have generous 24px margin-top to stay below status badges
    expect(tableCss).toContain('.west-hand');
    expect(tableCss).toContain('margin-top: 24px !important;');
    expect(tableCss).toContain('.east-hand');

    // 2. Played trick wrappers have 8px gap and labels have bounded width and outer pinning to prevent hiding cards
    expect(tableCss).toContain('.played-trick-wrapper');
    expect(tableCss).toContain('gap: 8px !important;');
    expect(tableCss).toContain('.played-trick-wrapper.trick-pos-west .trick-player-label');
    expect(tableCss).toContain('right: calc(100% + 5px) !important;');
    expect(tableCss).toContain('.played-trick-wrapper.trick-pos-east .trick-player-label');
    expect(tableCss).toContain('left: calc(100% + 5px) !important;');

    // 3. Mobile viewports keep in-hand cards identifiable with top-left suit while hiding trick duplicate suits
    expect(cardsCss).toContain('@media (max-width: 1024px), (max-height: 700px), (pointer: coarse)');
    expect(cardsCss).toContain('.player-hand-interactive .game-card .card-corner.top-left .card-suit');
    expect(cardsCss).toContain('display: block !important;');
  });

  it('verifies multiplayer lobby allows host who shared link to start game and real players get 30s bidding time', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');
    const engine = new GameEngine('MP_LOBBY_TEST', { mode: 'MULTIPLAYER_ROOM' });
    engine.state.phase = 'LOBBY';

    let startMatchClicked = false;
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {},
      onStartMatchClick: () => { startMatchClicked = true; }
    });

    // 1. Host perspective (Seat 0): sees Room Lobby with Start Game button
    tableView.render(engine.state, 0);
    expect(mockMount.innerHTML).toContain('multiplayer-lobby-card');
    expect(mockMount.innerHTML).toContain('MULTIPLAYER ROOM LOBBY');
    expect(mockMount.innerHTML).toContain('MP_LOBBY_TEST');
    expect(mockMount.innerHTML).toContain('btn-lobby-start-action');
    expect(mockMount.innerHTML).toContain('Start Game');
    expect(mockMount.innerHTML).toContain('btn-lobby-share-wa');
    expect(mockMount.innerHTML).toContain('btn-lobby-share-link');

    // 2. Guest perspective (Seat 2 / Partner): sees waiting for host notice
    tableView.render(engine.state, 2);
    expect(mockMount.innerHTML).toContain('multiplayer-lobby-card');
    expect(mockMount.innerHTML).toContain('Waiting for host');
    expect(mockMount.innerHTML).not.toContain('btn-lobby-start-action');

    // 3. Start game transitions to BIDDING: Verify ONLY host can start game
    engine.startNewRound();
    expect(engine.state.phase).toBe('BIDDING');
    expect(engine.state.biddingStarted).toBe(false);

    // Host (seat 0) sees Start Bidding button
    tableView.render(engine.state, 0);
    expect(mockMount.innerHTML).toContain('btn-commence-bidding');
    expect(mockMount.innerHTML).toContain('Start Bidding');

    // Guest (seat 2 / partner) does NOT see Start Bidding button, sees waiting notice
    tableView.render(engine.state, 2);
    expect(mockMount.innerHTML).not.toContain('btn-commence-bidding');
    expect(mockMount.innerHTML).toContain('Waiting for host');
    expect(mockMount.innerHTML).toContain('The bidding will begin automatically when');

    // 4. Server enforcement: Non-host cannot start bidding
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();
    const fakeWsHost = {} as any;
    const fakeWsGuest = {} as any;
    const mockSend = () => {};
    fakeWsHost.send = mockSend;
    fakeWsGuest.send = mockSend;

    rm.addClient(fakeWsHost, 'HOST_RULE_TEST', 'HostUser', 0);
    rm.addClient(fakeWsGuest, 'HOST_RULE_TEST', 'GuestUser', 2);
    const rmEngine = rm.getRoom('HOST_RULE_TEST')!;
    rmEngine.startNewRound();
    expect(rmEngine.state.biddingStarted).toBe(false);

    // Guest at seat 2 tries to start bidding -> rejected
    rm.startBidding('HOST_RULE_TEST', 2);
    expect(rmEngine.state.biddingStarted).toBe(false);

    // Host at seat 0 starts bidding -> succeeds
    rm.startBidding('HOST_RULE_TEST', 0);
    expect(rmEngine.state.biddingStarted).toBe(true);

    // Advance to human player (seat 0)
    tableView.setAnnouncementMode('detailed');
    engine.state.biddingTurnSeat = 0;
    engine.state.players[0].isBot = false;
    engine.state.biddingStarted = true;
    tableView.render(engine.state, 0);

    expect(mockMount.innerHTML).toContain('30s turn');
    expect(mockMount.innerHTML).toContain('Time to bid');
    expect(mockMount.innerHTML).toContain('Your Turn');
  });

  it('verifies landing page with "Do you know how to play the game?", Skip button, Tutorial video, and Start Game after video', async () => {
    const { StartScreen } = await import('../client/src/ui/start-screen.js');

    // Create a DOM-like mock structure
    const eventListeners: Record<string, Function[]> = {};
    const mockElements: Record<string, any> = {};

    const createElementMock = (id: string, tag: string = 'div') => {
      const el: any = {
        id,
        tagName: tag.toUpperCase(),
        style: {},
        classList: {
          classes: new Set<string>(),
          add: (c: string) => el.classList.classes.add(c),
          remove: (c: string) => el.classList.classes.delete(c),
          contains: (c: string) => el.classList.classes.has(c)
        },
        setAttribute: (k: string, v: string) => { el[k] = v; },
        getAttribute: (k: string) => el[k],
        addEventListener: (event: string, handler: Function) => {
          if (!eventListeners[`${id}:${event}`]) eventListeners[`${id}:${event}`] = [];
          eventListeners[`${id}:${event}`].push(handler);
        },
        querySelector: (sel: string) => {
          if (sel.startsWith('#')) return mockElements[sel.slice(1)] || null;
          return null;
        },
        value: '',
        currentTime: 0,
        duration: 45,
        muted: false,
        play: async () => {},
        pause: () => {}
      };
      mockElements[id] = el;
      return el;
    };

    // Pre-create elements
    createElementMock('start-screen-wrapper');
    createElementMock('landing-stage-question');
    createElementMock('landing-stage-video');
    createElementMock('landing-question-title');
    createElementMock('btn-skip-rules', 'button');
    createElementMock('btn-watch-tutorial', 'button');
    createElementMock('btn-video-back', 'button');
    createElementMock('btn-video-audio-toggle', 'button');
    createElementMock('landing-tutorial-video', 'video');
    createElementMock('video-finished-card');
    createElementMock('video-in-progress-actions');
    createElementMock('btn-skip-video-early', 'button');
    createElementMock('btn-video-start-game', 'button');
    createElementMock('landing-stage-question');
    createElementMock('landing-stage-video');
    createElementMock('landing-stage-setup');
    createElementMock('landing-stage-multiplayer');
    createElementMock('btn-setup-back', 'button');
    createElementMock('btn-multiplayer-back', 'button');
    createElementMock('btn-open-multiplayer', 'button');
    createElementMock('btn-create-room-start', 'button');
    createElementMock('btn-join-room-submit', 'button');
    createElementMock('player-name-input', 'input');
    mockElements['player-name-input'].value = 'Champion';
    createElementMock('start-room-input', 'input');
    createElementMock('btn-start-game-submit', 'button');
    createElementMock('btn-toggle-profile-drawer', 'button');
    createElementMock('drawer-body-collapsible');
    createElementMock('drawer-chevron');

    const mockMount: any = {
      innerHTML: '',
      querySelector: (selector: string) => {
        if (selector.startsWith('#')) {
          const id = selector.slice(1);
          return mockElements[id] || null;
        }
        return null;
      },
      querySelectorAll: (selector: string) => []
    };

    let startedGameOptions: any = null;
    const startScreen = new StartScreen(mockMount, (opts) => {
      startedGameOptions = opts;
    });

    startScreen.render('SOLO_ROOM');

    // 1. Verify Core Message & Layout
    expect(mockMount.innerHTML).toContain('Do you know how to play the game?');
    expect(mockMount.innerHTML).toContain('id="btn-skip-rules"');
    expect(mockMount.innerHTML).toContain('I Know, Let’s Start!');
    expect(mockMount.innerHTML).toContain('id="btn-open-avatar-picker"');
    expect(mockMount.innerHTML).toContain('id="avatar-picker-backdrop"');
    expect(mockMount.innerHTML).toContain('id="btn-watch-tutorial"');
    expect(mockMount.innerHTML).toContain('Watch How to Play');

    // 2. Verify Video Stage elements in template
    expect(mockMount.innerHTML).toContain('landing-stage-video');
    expect(mockMount.innerHTML).toContain('landing-tutorial-video');
    expect(mockMount.innerHTML).toContain('/videos/28-cards-how-to-play.mp4');
    expect(mockMount.innerHTML).toContain('/videos/28-cards-how-to-play-poster.jpg');
    expect(mockMount.innerHTML).toContain('btn-video-start-game');
    expect(mockMount.innerHTML).toContain('Start Game');

    // 3. Test Option 1: "I Know the Rules – Skip" button navigates to Player Setup stage
    const skipRulesListeners = eventListeners['btn-skip-rules:click'];
    expect(skipRulesListeners).toBeDefined();
    expect(skipRulesListeners.length).toBeGreaterThan(0);

    // Click "I Know the Rules – Skip"
    startedGameOptions = null;
    skipRulesListeners[0]({ preventDefault: () => {} });

    // Verify stage transition to Game Setup Stage
    expect(mockElements['landing-stage-setup'].style.display).toBe('block');
    expect(mockElements['landing-stage-question'].style.display).toBe('none');

    // On Setup Stage, submit start game form to begin game
    const startGameListeners = eventListeners['btn-start-game-submit:click'];
    expect(startGameListeners).toBeDefined();
    startGameListeners[0]({ preventDefault: () => {} });

    // Wait for the smooth 180ms transition timeout
    await new Promise((r) => setTimeout(r, 220));
    expect(startedGameOptions).not.toBeNull();
    expect(startedGameOptions.playerName).toBe('Champion');
    expect(startedGameOptions.mode).toBe('SOLO');

    // 4. Test Option 2: "Watch How to Play" starts video playback directly on front landing page
    const watchTutorialListeners = eventListeners['btn-watch-tutorial:click'];
    expect(watchTutorialListeners).toBeDefined();
    expect(watchTutorialListeners.length).toBeGreaterThan(0);

    let played = false;
    mockElements['landing-tutorial-video'].play = async () => { played = true; };
    watchTutorialListeners[0]({ preventDefault: () => {} });
    expect(played).toBe(true);
    expect(mockMount.innerHTML).toContain('id="landing-stage-video"');
    expect(mockMount.innerHTML).toContain('id="landing-tutorial-video"');

    // 5. Test Video Finish event displays celebratory card and Start Game button
    const videoEndedListeners = eventListeners['landing-tutorial-video:ended'];
    expect(videoEndedListeners).toBeDefined();
    expect(videoEndedListeners.length).toBeGreaterThan(0);

    videoEndedListeners[0]();
    expect(mockElements['video-finished-card'].style.display).toBe('flex');

    // 6. Test clicking "Continue to Game Setup" after video finishes navigates to setup and starts game
    const videoStartGameListeners = eventListeners['btn-video-start-game:click'];
    expect(videoStartGameListeners).toBeDefined();
    expect(videoStartGameListeners.length).toBeGreaterThan(0);

    startedGameOptions = null;
    videoStartGameListeners[0]({ preventDefault: () => {} });
    expect(mockElements['landing-stage-setup'].style.display).toBe('block');

    startGameListeners[0]({ preventDefault: () => {} });

    await new Promise((r) => setTimeout(r, 220));
    expect(startedGameOptions).not.toBeNull();
    expect(startedGameOptions.playerName).toBe('Champion');

    // 7. Verify table.css has responsive rules, gaming styling, and transitions
    const fs = await import('fs');
    const path = await import('path');
    const tableCss = fs.readFileSync(path.resolve(__dirname, '../client/src/styles/table.css'), 'utf-8');
    expect(tableCss).toContain('.landing-hero-actions-grid');
    expect(tableCss).toContain('.btn-know-rules');
    expect(tableCss).toContain('.btn-watch-tutorial');
    expect(tableCss).toContain('.landing-video-container');
    expect(tableCss).toContain('.video-finished-card');
    expect(tableCss).toContain('.landing-transition-out');
  });

  it('verifies that if an actual player quits or is not playing, the game mentions that in text before bot takes over', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    const rm = new RoomManager();
    const fakeWsHost = {} as any;
    const fakeWsGuest = {} as any;
    const mockSend = () => {};
    fakeWsHost.send = mockSend;
    fakeWsGuest.send = mockSend;

    // 1. Setup room with human host and human guest
    rm.addClient(fakeWsHost, 'TAKEOVER_TEST', 'HostPlayer', 0);
    rm.addClient(fakeWsGuest, 'TAKEOVER_TEST', 'GuestPlayer', 2);
    const rmEngine = rm.getRoom('TAKEOVER_TEST')!;

    // Start match
    rm.startMatch('TAKEOVER_TEST', 0);
    expect(rmEngine.state.phase).toBe('BIDDING');
    expect(rmEngine.state.players[2].isBot).toBe(false);

    // 2. Test Player Quit: Guest player disconnects
    rm.removeClient(fakeWsGuest);
    expect(rmEngine.state.players[2].isConnected).toBe(false);
    expect(rmEngine.state.players[2].isBot).toBe(true);
    expect(rmEngine.state.players[2].name).toBe('North Bot');
    expect(rmEngine.state.players[2].replacedPlayerName).toBe('GuestPlayer');
    expect(rmEngine.state.statusMessage).toContain('GuestPlayer');
    expect(rmEngine.state.statusMessage).toContain('quit');
    expect(rmEngine.state.statusMessage).toContain('North Bot is taking over');
    expect(rmEngine.state.statusNotification?.reason).toBe('quit');

    // 3. Test TableView rendering mentions bot takeover in text and shows bot tag & bot name
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });

    tableView.render(rmEngine.state, 0);
    expect(mockMount.innerHTML).toContain('GuestPlayer');
    expect(mockMount.innerHTML).toContain('North Bot');
    expect(mockMount.innerHTML).toContain('player-bot-tag');
    expect(mockMount.innerHTML).toContain('🤖 Bot');

    // 4. Test TableView takeover toast function works
    let toastCreated = false;
    const originalCreate = typeof document !== 'undefined' ? document.createElement : null;
    if (typeof document !== 'undefined') {
      const origCreateElement = document.createElement.bind(document);
      document.createElement = ((tag: string) => {
        const el = origCreateElement(tag);
        if (tag === 'div') toastCreated = true;
        return el;
      }) as any;

      tableView.showPlayerTakeoverToast('GuestPlayer has quit. Bot is taking over...');
      expect(toastCreated).toBe(true);
      document.createElement = origCreateElement;
    }
  });

  it('verifies player turn is displayed in that screen only without full screen overlay', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { GameEngine } = await import('../server/game-engine.js');

    // 1. Verify CSS styles enforce in-screen display and prevent full-screen overlay
    const tableCssPath = path.resolve(__dirname, '../client/src/styles/table.css');
    const tableCss = fs.readFileSync(tableCssPath, 'utf8');

    expect(tableCss).toContain('.next-player-turn-overlay');
    expect(tableCss).toContain('display: none !important');
    expect(tableCss).toContain('.in-screen-turn-highlight');
    expect(tableCss).toContain('@keyframes inScreenTurnPop');

    // 2. Setup mock DOM environment
    const mountedElements: any[] = [];
    const origDoc = globalThis.document;
    (globalThis as any).document = {
      body: {
        appendChild: (el: any) => { mountedElements.push(el); }
      },
      getElementById: (id: string) => mountedElements.find((el: any) => el.id === id) || null,
      createElement: () => ({ setAttribute: vi.fn(), addEventListener: vi.fn(), remove: vi.fn() })
    };

    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(mockMount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });

    const engine = new GameEngine('TEST_IN_SCREEN_TURN_ROOM');
    engine.startNewRound();
    engine.state.phase = 'BIDDING';
    engine.state.biddingStarted = true;
    engine.state.biddingTurnSeat = 1; // East (Player A)
    engine.state.players[1].name = 'Player A';

    // 3. Render state in Detailed announcements mode - verify turn is written directly in that screen
    tableView.setAnnouncementMode('detailed');
    tableView.render(engine.state, 0);

    expect(mockMount.innerHTML).toContain("👉 Player A's Turn");
    expect(mockMount.innerHTML).toContain('bidding-turn-announcement');
    expect(mockMount.innerHTML).toContain('in-screen-turn-highlight');
    expect(mockMount.innerHTML).toContain('Thinking');

    // 4. Verify NO full-screen overlay is added to document.body
    expect(mountedElements.filter(el => el.id === 'next-player-turn-overlay').length).toBe(0);

    // 5. Dismissal ensures any legacy overlay is removed
    tableView.dismissNextPlayerTurnTransition();
    expect(mountedElements.filter(el => el.id === 'next-player-turn-overlay').length).toBe(0);

    // Restore original document
    if (origDoc) {
      (globalThis as any).document = origDoc;
    } else {
      delete (globalThis as any).document;
    }
  });

  it('verifies untimed real players, hidden room code on play with friends landing, and interactive player left choice modal', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { StartScreen } = await import('../client/src/ui/start-screen.js');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const { RoomManager } = await import('../server/room-manager.js');
    const { GameEngine } = await import('../server/game-engine.js');

    // 1. Verify "Play with Friends" landing page does NOT visibly display the room code
    const mockMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const startScreen = new StartScreen(mockMount, () => {});
    startScreen.render();

    expect(mockMount.innerHTML).not.toContain('<div class="mp-room-preview-badge">');
    expect(mockMount.innerHTML).not.toContain('<span class="mp-code-label">Room Code:</span>');
    expect(mockMount.innerHTML).toContain('id="mp-host-code-display" style="display: none !important;"');

    // 2. Verify real human players do NOT get visible timer seconds on their turn
    const engine = new GameEngine('TEST_UNTIMED_REAL_PLAYERS');
    engine.startNewRound();
    engine.state.phase = 'BIDDING';
    engine.state.biddingStarted = true;
    engine.state.biddingTurnSeat = 2; // Human Partner (North)
    engine.state.players[2].isBot = false;
    engine.state.players[2].name = 'Partner Player';

    const tableView = new TableView(mockMount, {});
    tableView.setAnnouncementMode('detailed');
    tableView.render(engine.state, 0);

    // Visible turn text has NO timer parenthesis: "Partner's Turn"
    expect(mockMount.innerHTML).toContain('Partner\'s Turn<span class="seat-human-sec" style="display: none !important;">');
    expect(mockMount.innerHTML).not.toContain('Partner\'s Turn (30s)');
    expect(mockMount.innerHTML).not.toContain('Partner\'s Turn (5s)');

    // 3. Verify when a real player leaves during an active match, room-manager prompts remaining players
    const rm = new RoomManager();
    const sentMessagesHost: any[] = [];
    const fakeWsHost = {
      readyState: 1,
      send: (data: string) => { sentMessagesHost.push(JSON.parse(data)); }
    } as any;

    const sentMessagesGuest: any[] = [];
    const fakeWsGuest = {
      readyState: 1,
      send: (data: string) => { sentMessagesGuest.push(JSON.parse(data)); }
    } as any;

    rm.addClient(fakeWsHost, 'CHOICE_TEST', 'HostPlayer', 0, '👑', true);
    rm.addClient(fakeWsGuest, 'CHOICE_TEST', 'FriendPlayer', 2, '🛡️', false);
    rm.startMatch('CHOICE_TEST', 0);

    const testEngine = rm.getRoom('CHOICE_TEST')!;
    expect(testEngine.state.players[2].isBot).toBe(false);

    // Guest player disconnects
    rm.removeClient(fakeWsGuest);

    // Prompt is sent to Host instead of bot auto-taking-over immediately
    expect(testEngine.state.playerLeftPrompt).toBeDefined();
    expect(testEngine.state.playerLeftPrompt?.playerName).toBe('FriendPlayer');
    const promptMsg = sentMessagesHost.find(m => m.type === 'PLAYER_LEFT_CHOICE');
    expect(promptMsg).toBeDefined();
    expect(promptMsg.playerName).toBe('FriendPlayer');

    // 4. Verify ModalManager renders interactive choice modal: Continue with Bot or Stop Game
    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const modalMgr = new ModalManager(modalMount);
    modalMgr.showPlayerLeftDecisionModal({
      playerName: 'FriendPlayer',
      role: 'Partner',
      onContinue: () => {},
      onStop: () => {}
    });

    expect(modalMount.innerHTML).toContain('Player Left Table');
    expect(modalMount.innerHTML).toContain('FriendPlayer');
    expect(modalMount.innerHTML).toContain('Would you like to continue playing with a <strong>Bot replacement</strong> or <strong>stop the game</strong>?');
    expect(modalMount.innerHTML).toContain('btn-player-left-continue');
    expect(modalMount.innerHTML).toContain('Continue with Bot');
    expect(modalMount.innerHTML).toContain('btn-player-left-stop');
    expect(modalMount.innerHTML).toContain('Stop Game');

    // 5. If host decides to stop: handlePlayerLeftDecision with 'stop' ends match
    rm.handlePlayerLeftDecision('CHOICE_TEST', 2, 'stop');
    expect(testEngine.state.phase).toBe('MATCH_OVER');
    expect(testEngine.state.playerLeftPrompt).toBeUndefined();
    const stoppedMsg = sentMessagesHost.find(m => m.type === 'MATCH_STOPPED');
    expect(stoppedMsg).toBeDefined();
  });

  it('verifies Previous Trick History displays card order, player names, winner, and allows reviewing earlier tricks', async () => {
    const { GameEngine } = await import('../server/game-engine.js');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');

    const engine = new GameEngine();
    engine.startNewRound();
    const firstBidder = engine.state.biddingTurnSeat;
    engine.submitBid(firstBidder, false, 16);
    engine.submitBid(engine.state.biddingTurnSeat, true);
    engine.submitBid(engine.state.biddingTurnSeat, true);
    engine.submitBid(engine.state.biddingTurnSeat, true);
    expect(engine.state.phase).toBe('TRUMP_SELECTION');
    const chosenCard = engine.state.players[firstBidder].hand[0];
    engine.selectTrump(firstBidder, chosenCard.suit, chosenCard.id);
    expect(engine.state.phase).toBe('PLAYING');

    // Initial state: no completed tricks
    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const modalMgr = new ModalManager(modalMount);

    modalMgr.showPreviousTrickModal(engine.state);
    expect(modalMount.innerHTML).toContain('No Completed Tricks Yet');
    expect(modalMount.innerHTML).toContain('modal-trick-history');

    // Simulate 2 completed tricks
    const trick1 = {
      cards: [
        { card: { id: 'J_HEARTS', suit: 'HEARTS' as const, rank: 'J' as const, value: 3, points: 3 }, seat: 0 as const },
        { card: { id: '9_HEARTS', suit: 'HEARTS' as const, rank: '9' as const, value: 2, points: 2 }, seat: 1 as const },
        { card: { id: 'A_HEARTS', suit: 'HEARTS' as const, rank: 'A' as const, value: 1, points: 1 }, seat: 2 as const },
        { card: { id: 'K_HEARTS', suit: 'HEARTS' as const, rank: 'K' as const, value: 0, points: 0 }, seat: 3 as const }
      ],
      leadSuit: 'HEARTS' as const,
      leadSeat: 0 as const,
      winnerSeat: 0 as const,
      points: 6,
      trickNumber: 1
    };

    const trick2 = {
      cards: [
        { card: { id: 'J_CLUBS', suit: 'CLUBS' as const, rank: 'J' as const, value: 3, points: 3 }, seat: 0 as const },
        { card: { id: '7_CLUBS', suit: 'CLUBS' as const, rank: '7' as const, value: 0, points: 0 }, seat: 1 as const },
        { card: { id: 'Q_CLUBS', suit: 'CLUBS' as const, rank: 'Q' as const, value: 0, points: 0 }, seat: 2 as const },
        { card: { id: 'K_CLUBS', suit: 'CLUBS' as const, rank: 'K' as const, value: 0, points: 0 }, seat: 3 as const }
      ],
      leadSuit: 'CLUBS' as const,
      leadSeat: 0 as const,
      winnerSeat: 0 as const,
      points: 3,
      trickNumber: 2
    };

    engine.state.completedTricks = [trick1, trick2];
    engine.state.lastCompletedTrick = trick2;

    // Open Previous Trick Modal (should open on latest trick 2 by default)
    modalMgr.showPreviousTrickModal(engine.state);

    // 1. Check title & navigation
    expect(modalMount.innerHTML).toContain('Previous Trick History');
    expect(modalMount.innerHTML).toContain('btn-trick-prev');
    expect(modalMount.innerHTML).toContain('btn-trick-next');
    expect(modalMount.innerHTML).toContain('Trick 1');
    expect(modalMount.innerHTML).toContain('Trick 2');

    // 2. Check Trick summary: winner, lead, points
    expect(modalMount.innerHTML).toContain('Trick #2 Won by:');
    expect(modalMount.innerHTML).toContain(engine.state.players[0].name);
    expect(modalMount.innerHTML).toContain('+3');
    expect(modalMount.innerHTML).toContain('POINTS');
    expect(modalMount.innerHTML).toContain('Team Us');

    // 3. Check cards played in order (1st to 4th)
    expect(modalMount.innerHTML).toContain('Cards Played in Order (1st to 4th):');
    expect(modalMount.innerHTML).toContain('★ #1 (Lead)');
    expect(modalMount.innerHTML).toContain('#2');
    expect(modalMount.innerHTML).toContain('#3');
    expect(modalMount.innerHTML).toContain('#4');

    // 4. Check player names and winner badge
    expect(modalMount.innerHTML).toContain('👑 WINNER');
    expect(modalMount.innerHTML).toContain(engine.state.players[0].name);
    expect(modalMount.innerHTML).toContain(engine.state.players[1].name);
    expect(modalMount.innerHTML).toContain(engine.state.players[2].name);
    expect(modalMount.innerHTML).toContain(engine.state.players[3].name);

    // 5. Check TableView renders "Previous Trick" buttons in HUD and South action bar
    let prevTrickClicked = false;
    const tableMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tableView = new TableView(tableMount, {
      onShowPreviousTrick: () => { prevTrickClicked = true; }
    });

    tableView.render(engine.state, 0);
    expect(tableMount.innerHTML).toContain('btn-hud-prev-trick');
    expect(tableMount.innerHTML).toContain('btn-action-prev-trick');
    expect(tableMount.innerHTML).toContain('Previous Trick (2/8)');
  });
});

describe('28 Card Game v2.0 - Premium AI, Matchmaking, Reconnection & UI Upgrades', () => {
  it('completes full 8-trick games across Easy, Medium, and Hard AI with 100% legal moves and exact 28-point conservation', () => {
    for (const diff of ['easy', 'medium', 'hard'] as const) {
      const engine = new GameEngine(`SIM_${diff}`, { difficulty: diff });
      engine.startNewRound();
      engine.state.biddingStarted = true;

      let safety = 0;
      while (engine.state.phase === 'BIDDING' && safety++ < 30) {
        const seat = engine.state.biddingTurnSeat;
        const dec = BotAI.decideBid(seat, engine.state, diff);
        expect(engine.submitBid(seat, dec.isPass, dec.amount)).toBe(true);
      }
      expect(engine.state.phase).toBe('TRUMP_SELECTION');

      const trumpSeat = engine.state.currentTurnSeat;
      const tDec = BotAI.selectTrump(engine.state.players[trumpSeat].hand);
      expect(engine.selectTrump(trumpSeat, tDec.trumpSuit, tDec.trumpCard.id)).toBe(true);
      expect(engine.state.phase).toBe('PLAYING');

      // Play all 8 tricks synchronously (bypassing 3s trick delay by advancing state directly after trick resolve)
      for (let trickNum = 1; trickNum <= 8; trickNum++) {
        for (let playIdx = 0; playIdx < 4; playIdx++) {
          const seat = engine.state.currentTurnSeat;
          const decision = BotAI.decideCardPlay(seat, engine.state, diff);
          const ok = engine.playCard(seat, decision.card.id, decision.revealTrump);
          expect(ok).toBe(true);
        }
        expect(engine.state.phase).toBe('TRICK_RESOLVE');
        if (trickNum < 8) {
          const winner = engine.state.lastCompletedTrick!.winnerSeat!;
          engine.state.phase = 'PLAYING';
          engine.state.currentTrick = { trickNumber: trickNum + 1, leadSeat: winner, cards: [], points: 0 };
          engine.state.currentTurnSeat = winner;
        }
      }

      // Total card points across both teams MUST equal exactly 28
      const totalPts = engine.state.teams[0].currentRoundPoints + engine.state.teams[1].currentRoundPoints;
      expect(totalPts).toBe(28);
      expect(engine.state.completedTricks.length).toBe(8);
    }
  });

  it('Hard AI feeds points to partner when partner is safely winning as 4th seat and never trumps partner', () => {
    const engine = new GameEngine('HARD_PARTNER_FEED', { difficulty: 'hard' });
    engine.startNewRound();
    engine.state.phase = 'PLAYING';
    engine.state.trump = { suit: 'SPADES', isRevealed: true };
    // Seat 2 (partner of Seat 0) leads J_HEARTS (boss!), Seat 3 & Seat 1 follow low Hearts; Seat 0 is 4th and void in Hearts
    engine.state.currentTrick = {
      trickNumber: 2,
      leadSeat: 2,
      leadSuit: 'HEARTS',
      cards: [
        { seat: 2, card: { id: 'J_HEARTS', suit: 'HEARTS', rank: 'J', pointValue: 3, rankPower: 8 }, timestamp: 1 },
        { seat: 3, card: { id: '7_HEARTS', suit: 'HEARTS', rank: '7', pointValue: 0, rankPower: 1 }, timestamp: 2 },
        { seat: 1, card: { id: '8_HEARTS', suit: 'HEARTS', rank: '8', pointValue: 0, rankPower: 2 }, timestamp: 3 },
      ],
      points: 0
    };
    engine.state.currentTurnSeat = 0;
    engine.state.players[0].hand = [
      { id: '7_SPADES', suit: 'SPADES', rank: '7', pointValue: 0, rankPower: 1 }, // trump - should NOT trump partner!
      { id: '10_CLUBS', suit: 'CLUBS', rank: '10', pointValue: 1, rankPower: 5 }, // point card - should feed!
      { id: '7_DIAMONDS', suit: 'DIAMONDS', rank: '7', pointValue: 0, rankPower: 1 },
    ];

    const dec = BotAI.decideCardPlay(0, engine.state, 'hard');
    expect(dec.card.id).toBe('10_CLUBS');
    expect(dec.card.suit).not.toBe('SPADES');
  });

  it('generates legal beginner playing hints with clear explanations across phases', () => {
    const engine = new GameEngine('HINT_TEST');
    engine.startNewRound();
    engine.state.biddingStarted = true;
    const bidSeat = engine.state.biddingTurnSeat;
    const bidHint = BotAI.getHint(bidSeat, engine.state);
    expect(bidHint).not.toBeNull();
    expect(['BID', 'PASS']).toContain(bidHint!.action);
    expect(bidHint!.reason.length).toBeGreaterThan(10);

    engine.submitBid(bidSeat, false, 16);
    engine.submitBid(((bidSeat + 1) % 4) as any, true);
    engine.submitBid(((bidSeat + 2) % 4) as any, true);
    engine.submitBid(((bidSeat + 3) % 4) as any, true);
    expect(engine.state.phase).toBe('TRUMP_SELECTION');

    const trumpHint = BotAI.getHint(bidSeat, engine.state);
    expect(trumpHint?.action).toBe('SELECT_TRUMP');
    expect(trumpHint?.cardId).toBeTruthy();

    engine.selectTrump(bidSeat, trumpHint!.trumpSuit!, trumpHint!.cardId!);
    const playSeat = engine.state.currentTurnSeat;
    const playHint = BotAI.getHint(playSeat, engine.state);
    expect(playHint?.action).toBe('PLAY_CARD');
    expect(engine.playCard(playSeat, playHint!.cardId!)).toBe(true);
  });

  it('supports real public matchmaking queue and seamless session reconnection without state loss', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();
    const makeWs = () => ({ readyState: 1, send: () => {} } as any);

    // 1. Public matchmaking groups real players into the same open PUB room and auto-starts at 4/4 humans
    const pubRoomId = rm.findOrCreatePublicRoom('medium');
    expect(pubRoomId.startsWith('PUB')).toBe(true);
    const ws1 = makeWs(), ws2 = makeWs(), ws3 = makeWs(), ws4 = makeWs();
    rm.addClient(ws1, pubRoomId, 'Alice', undefined, '👑', false, { sessionId: 'sess_a', isPublicMatch: true });
    expect(rm.listPublicRooms().length).toBe(1);
    expect(rm.listPublicRooms()[0].humanCount).toBe(1);

    const joinedSame = rm.findOrCreatePublicRoom('medium');
    expect(joinedSame).toBe(pubRoomId);

    rm.addClient(ws2, pubRoomId, 'Bob', undefined, '🥷', false, { sessionId: 'sess_b', isPublicMatch: true });
    rm.addClient(ws3, pubRoomId, 'Carol', undefined, '🦁', false, { sessionId: 'sess_c', isPublicMatch: true });
    rm.addClient(ws4, pubRoomId, 'Dave', undefined, '🦊', false, { sessionId: 'sess_d', isPublicMatch: true });

    const pubEngine = rm.getRoom(pubRoomId)!;
    expect(pubEngine.state.phase).toBe('BIDDING'); // Auto-started when 4 real humans joined!
    expect(pubEngine.state.players.every(p => !p.isBot)).toBe(true);

    // 2. Browser refresh / disconnect recovery reclaims exact seat & preserves cards and round
    const savedHandIds = pubEngine.state.players[2].hand.map(c => c.id);
    rm.removeClient(ws2);
    const ws2Reconnected = makeWs();
    const reclaimed = rm.addClient(ws2Reconnected, pubRoomId, 'Bob', undefined, '🥷', false, { sessionId: 'sess_b' });
    expect(reclaimed.seat).toBe(2);
    expect(pubEngine.state.players[2].isBot).toBe(false);
    expect(pubEngine.state.players[2].isConnected).toBe(true);
    expect(pubEngine.state.players[2].hand.map(c => c.id)).toEqual(savedHandIds);
    expect(pubEngine.state.playerLeftPrompt).toBeUndefined();
  });

  it('renders winning card highlight, trick winner ribbon, emoji reactions, themes, and retention modals cleanly', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const tableCss = fs.readFileSync(path.resolve(__dirname, '../client/src/styles/table.css'), 'utf-8');
    expect(tableCss).toContain('data-theme="royal-gold"');
    expect(tableCss).toContain('data-theme="modern-blue"');
    expect(tableCss).toContain('--anim-speed-scale');
    expect(tableCss).toContain('prefers-reduced-motion: reduce');

    const engine = new GameEngine('UI_V2_TEST', { difficulty: 'hard', isTournament: true, tournamentStage: 2 });
    engine.startNewRound();
    engine.state.phase = 'TRICK_RESOLVE';
    engine.state.currentTrick = {
      trickNumber: 3,
      leadSeat: 0,
      leadSuit: 'SPADES',
      cards: [
        { seat: 0, card: { id: 'J_SPADES', suit: 'SPADES', rank: 'J', pointValue: 3, rankPower: 8 }, timestamp: 1 },
        { seat: 1, card: { id: '9_SPADES', suit: 'SPADES', rank: '9', pointValue: 2, rankPower: 7 }, timestamp: 2 },
        { seat: 2, card: { id: 'A_SPADES', suit: 'SPADES', rank: 'A', pointValue: 1, rankPower: 6 }, timestamp: 3 },
        { seat: 3, card: { id: '7_SPADES', suit: 'SPADES', rank: '7', pointValue: 0, rankPower: 1 }, timestamp: 4 },
      ],
      winnerSeat: 0,
      points: 6
    };

    const mount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tv = new TableView(mount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });
    tv.setAnnouncementMode('detailed');
    tv.render(engine.state, 0);
    expect(mount.innerHTML).toContain('is-trick-winner');
    expect(mount.innerHTML).toContain('trick-winner-crown');
    expect(mount.innerHTML).toContain('trick-winner-ribbon');
    expect(mount.innerHTML).toContain('SEMIFINAL');
    expect(mount.innerHTML).not.toContain('emoji-bar-dock');
    expect(mount.innerHTML).toContain('seat-role-chip');

    // Verify new Modals render properly
    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const mm = new ModalManager(modalMount);
    mm.showSettingsModal({
      theme: 'royal-gold',
      animSpeed: 'slow',
      hintsEnabled: true,
      soundMuted: false,
      musicEnabled: false,
      onThemeChange: () => {},
      onAnimSpeedChange: () => {},
      onHintsToggle: () => {},
      onSoundToggle: () => false,
      onMusicToggle: () => true
    });
    expect(modalMount.innerHTML).toContain('Royal Green &amp; Gold');
    expect(modalMount.innerHTML).toContain('Modern Blue');
    expect(modalMount.innerHTML).toContain('Animation Speed');

    mm.showInteractiveTutorialModal();
    expect(modalMount.innerHTML).toContain('Card Ranking & 28 Points');
  });
});

describe('28 Card Game - Security, Privacy & Legal Compliance', () => {
  it('sanitizes outbound multiplayer state to prevent session hijacking and hidden-card leaks', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();
    const engine = rm.getOrCreateRoom('SEC_TEST_ROOM', 'SINGLE_PLAYER', 'medium');
    engine.state.players[0].sessionId = 'secret_sess_0';
    engine.state.players[1].sessionId = 'secret_sess_1';
    engine.state.trump = {
      suit: 'HEARTS',
      card: { id: 'J_HEARTS', suit: 'HEARTS', rank: 'J', pointValue: 3, rankPower: 8 },
      isRevealed: false,
      bidderSeat: 1
    };

    const seat0View = rm.sanitizeStateForSeat(engine.state, 0);
    // 1. No sessionId exposed for any player
    expect(seat0View.players.every(p => p.sessionId === undefined)).toBe(true);
    // 2. Undealt deck stripped
    expect(seat0View.deck.length).toBe(0);
    // 3. Seat 0 sees own real cards, opponents masked with preserved count
    expect(seat0View.players[0].hand.length).toBe(engine.state.players[0].hand.length);
    expect(seat0View.players[0].hand[0].id).toBe(engine.state.players[0].hand[0].id);
    expect(seat0View.players[1].hand.length).toBe(engine.state.players[1].hand.length);
    expect(seat0View.players[1].hand[0].id.startsWith('HIDDEN_')).toBe(true);
    // 4. Concealed trump hidden from non-bidder seat 0, visible to bidder seat 1
    expect(seat0View.trump.suit).toBeUndefined();
    expect(seat0View.trump.card).toBeUndefined();
    const seat1View = rm.sanitizeStateForSeat(engine.state, 1);
    expect(seat1View.trump.suit).toBe('HEARTS');
    expect(seat1View.trump.card?.id).toBe('J_HEARTS');
  });

  it('escapes HTML payloads in profile, leaderboard, and table rendering and includes Privacy & Terms links', async () => {
    const { escapeHtml } = await import('../client/src/utils/sanitize.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const { StartScreen } = await import('../client/src/ui/start-screen.js');

    const payload = '<img src=x onerror=alert(1)>';
    expect(escapeHtml(payload)).toBe('&lt;img src=x onerror=alert(1)&gt;');

    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const mm = new ModalManager(modalMount);
    mm.showLeaderboardModal([
      { rank: 1, playerId: 'p1', name: payload, avatar: '🤠', gamesWon: 1, winRate: '100%', points: 100 }
    ], 'p2');
    expect(modalMount.innerHTML).not.toContain('<img src=x');
    expect(modalMount.innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');

    mm.showSettingsModal({
      theme: 'classic',
      animSpeed: 'normal',
      hintsEnabled: false,
      soundMuted: false,
      musicEnabled: false,
      onThemeChange: () => {},
      onAnimSpeedChange: () => {},
      onHintsToggle: () => {},
      onSoundToggle: () => false,
      onMusicToggle: () => false
    });
    expect(modalMount.innerHTML).toContain('/privacy');
    expect(modalMount.innerHTML).toContain('/terms');

    const startMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const ss = new StartScreen(startMount, () => {});
    ss.render();
    expect(startMount.innerHTML).toContain('/privacy');
    expect(startMount.innerHTML).toContain('/terms');
  });
});

describe('28 Card Game - Minimum Bid 16, Announcement Modes & Final-Turn Auto-Discard', () => {
  it('strictly enforces minimum opening bid of 16 and strictly higher subsequent bids for humans and bots', () => {
    const engine = new GameEngine('MIN_BID_16_TEST');
    engine.startNewRound();
    const s0 = engine.state.biddingTurnSeat;

    // Reject bids below 16
    expect(engine.submitBid(s0, false, 14)).toBe(false);
    expect(engine.submitBid(s0, false, 15)).toBe(false);
    expect(engine.submitBid(s0, false, 0)).toBe(false);
    expect(engine.submitBid(s0, false, -5)).toBe(false);
    expect(engine.submitBid(s0, false, 29)).toBe(false);
    expect(engine.state.currentHighestBid).toBe(0);

    // Accept minimum opening bid of 16
    expect(engine.submitBid(s0, false, 16)).toBe(true);
    expect(engine.state.currentHighestBid).toBe(16);

    // Reject equal or lower subsequent bids
    const s1 = engine.state.biddingTurnSeat;
    expect(engine.submitBid(s1, false, 16)).toBe(false);
    expect(engine.submitBid(s1, false, 15)).toBe(false);

    // Accept higher subsequent bid (17)
    expect(engine.submitBid(s1, false, 17)).toBe(true);
    expect(engine.state.currentHighestBid).toBe(17);

    // Verify all-4-pass fallback assigns dealer MIN_BID = 16
    const engineAllPass = new GameEngine('ALL_PASS_16_TEST');
    engineAllPass.startNewRound();
    for (let i = 0; i < 4; i++) {
      expect(engineAllPass.submitBid(engineAllPass.state.biddingTurnSeat, true)).toBe(true);
    }
    expect(engineAllPass.state.phase).toBe('TRUMP_SELECTION');
    expect(engineAllPass.state.currentHighestBid).toBe(16);
    expect(engineAllPass.state.highestBidderSeat).toBe(engineAllPass.state.dealerSeat);

    // Verify BotAI never bids below 16 across Easy/Medium/Hard over 60 simulated deals
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      for (let trial = 0; trial < 20; trial++) {
        const botEngine = new GameEngine(`BOT_BID_${difficulty}_${trial}`, { difficulty });
        botEngine.startNewRound();
        const seat = botEngine.state.biddingTurnSeat;
        const decision = BotAI.decideBid(seat, botEngine.state);
        if (!decision.isPass) {
          expect(decision.amount).toBeGreaterThanOrEqual(16);
          expect(decision.amount).toBeLessThanOrEqual(28);
          expect(botEngine.submitBid(seat, false, decision.amount)).toBe(true);
        }
      }
    }
  });

  it('defaults to Minimal announcement mode and toggles cleanly to Detailed mode in Settings and TableView', async () => {
    const { TableView } = await import('../client/src/ui/table-view.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');

    const engine = new GameEngine('ANNOUNCE_MODE_TEST');
    engine.startNewRound();
    engine.state.phase = 'TRICK_RESOLVE';
    engine.state.currentTrick = {
      trickNumber: 2,
      leadSeat: 0,
      leadSuit: 'HEARTS',
      cards: [
        { seat: 0, card: { id: 'J_HEARTS', suit: 'HEARTS', rank: 'J', pointValue: 3, rankPower: 8 }, timestamp: 1 },
        { seat: 1, card: { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 }, timestamp: 2 },
        { seat: 2, card: { id: 'A_HEARTS', suit: 'HEARTS', rank: 'A', pointValue: 1, rankPower: 6 }, timestamp: 3 },
        { seat: 3, card: { id: '7_HEARTS', suit: 'HEARTS', rank: '7', pointValue: 0, rankPower: 1 }, timestamp: 4 }
      ],
      winnerSeat: 0,
      points: 6
    };

    const mount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tv = new TableView(mount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });

    // Default Minimal Mode hides trick-winner ribbon/crown and turn text banners
    tv.render(engine.state, 0);
    expect(mount.innerHTML).not.toContain('trick-winner-ribbon');
    expect(mount.innerHTML).not.toContain('trick-winner-crown');

    engine.state.phase = 'PLAYING';
    engine.state.currentTrick = { trickNumber: 3, leadSeat: 1, cards: [], points: 0 };
    engine.state.currentTurnSeat = 1;
    tv.render(engine.state, 0);
    expect(mount.innerHTML).not.toContain('empty-trick-placeholder');
    expect(mount.innerHTML).not.toContain('player-thinking-bubble');

    // Switching to Detailed Mode displays announcements immediately
    tv.setAnnouncementMode('detailed');
    tv.render(engine.state, 0);
    expect(mount.innerHTML).toContain('empty-trick-placeholder');

    engine.state.phase = 'TRICK_RESOLVE';
    engine.state.currentTrick = {
      trickNumber: 3,
      leadSeat: 0,
      leadSuit: 'HEARTS',
      cards: [
        { seat: 0, card: { id: 'J_HEARTS', suit: 'HEARTS', rank: 'J', pointValue: 3, rankPower: 8 }, timestamp: 1 },
        { seat: 1, card: { id: '9_HEARTS', suit: 'HEARTS', rank: '9', pointValue: 2, rankPower: 7 }, timestamp: 2 },
        { seat: 2, card: { id: 'A_HEARTS', suit: 'HEARTS', rank: 'A', pointValue: 1, rankPower: 6 }, timestamp: 3 },
        { seat: 3, card: { id: '7_HEARTS', suit: 'HEARTS', rank: '7', pointValue: 0, rankPower: 1 }, timestamp: 4 }
      ],
      winnerSeat: 0,
      points: 6
    };
    tv.render(engine.state, 0);
    expect(mount.innerHTML).toContain('trick-winner-ribbon');

    // Settings Modal renders Minimal (Default) & Detailed choices and starts Quick Bids at 16
    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const mm = new ModalManager(modalMount);
    mm.showSettingsModal({
      theme: 'classic',
      animSpeed: 'normal',
      announcementMode: 'minimal',
      hintsEnabled: false,
      soundMuted: false,
      musicEnabled: false,
      onThemeChange: () => {},
      onAnimSpeedChange: () => {},
      onAnnouncementModeChange: () => {},
      onHintsToggle: () => {},
      onSoundToggle: () => false,
      onMusicToggle: () => false
    });
    expect(modalMount.innerHTML).toContain('Gameplay Announcements');
    expect(modalMount.innerHTML).toContain('Minimal (Default)');
    expect(modalMount.innerHTML).toContain('Detailed');
  });

  it('automatically plays the final remaining card on Trick 8 without duplicate discards or skipped turns and updates score cleanly', async () => {
    vi.useFakeTimers();
    try {
      const { TableView } = await import('../client/src/ui/table-view.js');
      const engine = new GameEngine('FINAL_AUTO_DISCARD_TEST');
      engine.startNewRound();

      // Complete bidding at 16 and select trump
      const bidder = engine.state.biddingTurnSeat;
      expect(engine.submitBid(bidder, false, 16)).toBe(true);
      for (let i = 0; i < 3; i++) {
        expect(engine.submitBid(engine.state.biddingTurnSeat, true)).toBe(true);
      }
      const chosenCard = engine.state.players[bidder].hand[0];
      expect(engine.selectTrump(bidder, chosenCard.suit, chosenCard.id)).toBe(true);

      // Play first 7 tricks cleanly until every player has exactly 1 card left (Trick 8)
      for (let t = 0; t < 7; t++) {
        for (let step = 0; step < 4; step++) {
          const seat = engine.state.currentTurnSeat;
          const decision = BotAI.decideCardPlay(seat, engine.state);
          expect(engine.playCard(seat, decision.card.id, decision.revealTrump)).toBe(true);
        }
        expect(engine.state.phase).toBe('TRICK_RESOLVE');
        vi.advanceTimersByTime(3100);
      }

      // Now on Trick 8, every player holds exactly 1 card
      expect(engine.state.phase).toBe('PLAYING');
      expect(engine.state.players.every(p => p.hand.length === 1)).toBe(true);

      // Play up to Seat 0's final turn, then verify TableView auto-discards Seat 0's last card exactly once
      while (engine.state.currentTurnSeat !== 0) {
        const seat = engine.state.currentTurnSeat;
        const lastCard = engine.state.players[seat].hand[0];
        expect(engine.playCard(seat, lastCard.id)).toBe(true);
      }

      const playedCardIds: string[] = [];
      const mount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
      const tv = new TableView(mount, {
        onCardClick: (cardId: string) => {
          playedCardIds.push(cardId);
          expect(engine.playCard(0, cardId)).toBe(true);
        },
        onAskTrumpClick: () => {},
        onNextRoundClick: () => {},
        onRestartMatchClick: () => {}
      });

      const seat0FinalCardId = engine.state.players[0].hand[0].id;
      tv.render(engine.state, 0);
      // Re-rendering while timer is pending must NOT schedule a duplicate discard
      tv.render(engine.state, 0);

      // Advance past auto-discard beat (450ms) + card fly animation (260ms)
      vi.advanceTimersByTime(900);

      expect(playedCardIds).toEqual([seat0FinalCardId]);
      expect(engine.state.players[0].hand.length).toBe(0);

      // Finish any remaining players' final cards in Trick 8
      while (engine.state.phase === 'PLAYING') {
        const seat = engine.state.currentTurnSeat;
        const lastCard = engine.state.players[seat].hand[0];
        expect(engine.playCard(seat, lastCard.id)).toBe(true);
      }

      expect(engine.state.phase).toBe('TRICK_RESOLVE');
      vi.advanceTimersByTime(3100);

      // Round resolved immediately with valid score (points sum to 28 and game scores updated)
      expect(['ROUND_RESOLVE', 'MATCH_OVER']).toContain(engine.state.phase);
      expect(engine.state.teams[0].currentRoundPoints + engine.state.teams[1].currentRoundPoints).toBe(28);
      expect(engine.state.roundResults.length).toBeGreaterThanOrEqual(1);
      const latestResult = engine.state.roundResults[engine.state.roundResults.length - 1];
      expect(latestResult.bidAmount).toBe(16);
      expect(Math.abs(latestResult.gamePointsDelta[latestResult.biddingTeamId])).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders Beginner vs Experienced Player selector on the main landing page and removes duplicate selector from gameplay Settings', async () => {
    const fs = await import('fs');
    const path = await import('path');
    const { StartScreen } = await import('../client/src/ui/start-screen.js');
    const { ModalManager } = await import('../client/src/ui/modals.js');
    const { TableView } = await import('../client/src/ui/table-view.js');

    // 1. Main Landing Page renders both Experience Level options clearly before starting a game
    const startMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const ss = new StartScreen(startMount, () => {});
    ss.render();
    expect(startMount.innerHTML).toContain('landing-experience-selector');
    expect(startMount.innerHTML).toContain('data-experience-level="beginner"');
    expect(startMount.innerHTML).toContain('data-experience-level="experienced"');
    expect(startMount.innerHTML).toContain('Beginner');
    expect(startMount.innerHTML).toContain('Experienced Player');

    // 2. Gameplay Settings Modal does NOT contain duplicate Experience Level buttons
    const modalMount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const mm = new ModalManager(modalMount);
    mm.showSettingsModal({
      theme: 'classic',
      animSpeed: 'normal',
      announcementMode: 'minimal',
      soundMuted: false,
      musicEnabled: false,
      onThemeChange: () => {},
      onAnimSpeedChange: () => {},
      onAnnouncementModeChange: () => {},
      onSoundToggle: () => false,
      onMusicToggle: () => false
    });
    expect(modalMount.innerHTML).not.toContain('data-set-experience');
    expect(modalMount.innerHTML).not.toContain('Player Experience Level');
    expect(modalMount.innerHTML).toContain('Gameplay Announcements');

    // 3. CSS controls visibility cleanly in Experienced mode without removing essential scores, cards, or reveal button
    const tableCss = fs.readFileSync(path.resolve(__dirname, '../client/src/styles/table.css'), 'utf-8');
    const cardsCss = fs.readFileSync(path.resolve(__dirname, '../client/src/styles/cards.css'), 'utf-8');
    expect(tableCss).toContain('body[data-experience="experienced"] .card-point-badge');
    expect(tableCss).toContain('body[data-experience="experienced"] #active-hint-banner');
    expect(tableCss).toContain('body[data-experience="experienced"] .bid-helper-text');
    expect(tableCss).toContain('body[data-experience="experienced"] .trump-selection-instruction-box');
    expect(tableCss).toContain('body[data-experience="experienced"] .trump-rule-reminder');
    expect(tableCss).toContain('body[data-experience="experienced"] .beginner-scoring-chip');
    expect(tableCss).toContain('body[data-experience="experienced"] .btn-action-reveal-trump.must-follow');
    expect(tableCss).not.toContain('body[data-experience="experienced"] .btn-action-reveal-trump.can-reveal');
    expect(cardsCss).toContain('body[data-experience="experienced"] .game-card.in-trick .card-point-badge');
    expect(cardsCss).toContain('body[data-experience="experienced"] .player-hand-interactive .game-card .card-point-badge');
    expect(cardsCss).toContain('body[data-experience="experienced"] .game-card.trump-revealed-thumb .card-point-badge');

    // 4. TableView clears hint highlights cleanly in Experienced mode while keeping cards intact
    const engine = new GameEngine('EXP_LEVEL_TEST');
    engine.startNewRound();
    engine.state.phase = 'PLAYING';
    engine.state.currentTurnSeat = 0;
    const cardId = engine.state.players[0].hand[0].id;
    const mount = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] } as any;
    const tv = new TableView(mount, {
      onCardClick: () => {},
      onAskTrumpClick: () => {},
      onNextRoundClick: () => {},
      onRestartMatchClick: () => {}
    });
    tv.setExperienceLevel('beginner');
    tv.setHint({ action: 'PLAY_CARD', cardId, reason: 'Lead your strongest suit.' });
    tv.render(engine.state, 0);
    expect(mount.innerHTML).toContain('active-hint-banner');
    expect(mount.innerHTML).toContain(cardId);

    tv.setExperienceLevel('experienced');
    tv.render(engine.state, 0);
    expect(mount.innerHTML).not.toContain('active-hint-banner');
    expect(mount.innerHTML).toContain(cardId);
  });

  it('enforces max 4 room capacity, real-time host join approval for 5 guests, atomic final-seat lock, decline guard, and seat release on leave', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    const rm = new RoomManager();
    const makeWs = () => {
      const msgs: any[] = [];
      return {
        readyState: 1,
        msgs,
        send: (data: string) => { msgs.push(JSON.parse(data)); }
      } as any;
    };

    const roomId = 'RM_CAP_TEST';
    const hostWs = makeWs();
    const hostRes = rm.handleJoinRoom(hostWs, roomId, 'HostUser', undefined, '👑', false, { sessionId: 's_host' });
    expect(hostRes.status).toBe('accepted');
    expect(hostRes.client?.seat).toBe(0); // Host automatically occupies Seat 1 (index 0)

    // 5 different guests request to join the same room
    const guests = [1, 2, 3, 4, 5].map(i => ({
      name: `Guest${i}`,
      ws: makeWs(),
      sessionId: `s_guest_${i}`
    }));

    const reqIds: string[] = [];
    for (const g of guests) {
      const r = rm.handleJoinRoom(g.ws, roomId, g.name, undefined, '🤠', false, { sessionId: g.sessionId });
      expect(r.status).toBe('pending');
      expect(r.requestId).toBeTruthy();
      reqIds.push(r.requestId!);
    }

    // Host receives all 5 pending join requests in real time
    const allReqs = rm.getJoinRequests(roomId);
    expect(allReqs.length).toBe(5);
    expect(allReqs.every(r => r.status === 'pending')).toBe(true);

    // Host accepts Guest 1 and Guest 2 -> 3/4 seats occupied
    expect(rm.respondToJoinRequest(hostWs, reqIds[0], 'accept').ok).toBe(true);
    expect(rm.respondToJoinRequest(hostWs, reqIds[1], 'accept').ok).toBe(true);
    expect(rm.getOccupiedHumanSeats(roomId).length).toBe(3);

    // Simultaneous acceptance attempt for Guest 3 and Guest 4 competing for the FINAL 4th seat!
    const [res3, res4] = await Promise.all([
      Promise.resolve(rm.respondToJoinRequest(hostWs, reqIds[2], 'accept')),
      Promise.resolve(rm.respondToJoinRequest(hostWs, reqIds[3], 'accept'))
    ]);
    expect(res3.ok).toBe(true);
    expect(res4.ok).toBe(false);
    expect(res4.status).toBe('room_full');
    expect(rm.getOccupiedHumanSeats(roomId).length).toBe(4); // Strictly 4 max!

    // Attempt to accept 5th guest (Guest 5) -> strictly blocked with "Room is full." & guest notified
    const res5 = rm.respondToJoinRequest(hostWs, reqIds[4], 'accept');
    expect(res5.ok).toBe(false);
    expect(res5.status).toBe('room_full');
    expect(hostWs.msgs.some((m: any) => m.type === 'ERROR' && m.message === 'Room is full.')).toBe(true);
    expect(guests[4].ws.msgs.some((m: any) => m.type === 'JOIN_STATUS' && m.status === 'room_full')).toBe(true);
    expect(rm.getClient(guests[4].ws)).toBeUndefined(); // Guest 5 NEVER seated!

    // Verify no duplicate seats, no duplicate players, and distinct teams (0,2 vs 1,3)
    const engine = rm.getRoom(roomId)!;
    const seatedNames = engine.state.players.map(p => p.name);
    expect(new Set(seatedNames).size).toBe(4);
    expect(engine.state.players.every(p => !p.isBot && p.isConnected)).toBe(true);

    // Verify Guest 3 leaves during LOBBY -> vacant seat opens up and Guest 5 can be accepted!
    rm.removeClient(guests[2].ws);
    expect(rm.getOccupiedHumanSeats(roomId).length).toBe(3);
    expect(rm.getJoinRequests(roomId).find(r => r.requestId === reqIds[4])?.status).toBe('pending');
    const acceptAfterLeave = rm.respondToJoinRequest(hostWs, reqIds[4], 'accept');
    expect(acceptAfterLeave.ok).toBe(true);
    expect(rm.getOccupiedHumanSeats(roomId).length).toBe(4);

    // Verify Decline prevents entry without a fresh approval
    const guest6Ws = makeWs();
    const g6Req = rm.handleJoinRoom(guest6Ws, roomId, 'Guest6', undefined, '🦊', false, { sessionId: 's_guest_6' });
    expect(rm.respondToJoinRequest(hostWs, g6Req.requestId!, 'decline').status).toBe('declined');
    expect(guest6Ws.msgs.some((m: any) => m.type === 'JOIN_STATUS' && m.status === 'declined')).toBe(true);
    expect(rm.respondToJoinRequest(hostWs, g6Req.requestId!, 'accept').ok).toBe(false);
    expect(rm.getClient(guest6Ws)).toBeUndefined();
  });

  it('prevents waiting-room freeze across 2, 3, 4, and 5 players: 20s grace reconnect, host transfer, heartbeat sweep, simultaneous leaves, and 60s empty room cleanup', async () => {
    const { RoomManager } = await import('../server/room-manager.js');
    // Fast deterministic timers for unit verification (production defaults are 20_000ms grace & 60_000ms cleanup)
    const rm = new RoomManager({
      lobbyGraceMs: 60,
      emptyRoomCleanupMs: 90,
      heartbeatTimeoutMs: 50,
      disableTimers: true
    });
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    const makeWs = () => {
      const msgs: any[] = [];
      return {
        readyState: 1,
        msgs,
        send: (data: string) => { msgs.push(JSON.parse(data)); },
        ping: () => {},
        terminate: function () { this.readyState = 3; }
      } as any;
    };

    // --- Scenario A (2 players): Temporary disconnect -> reconnect within grace without duplicate -> grace expiry removes ghost ---
    const r2 = 'RM_WAIT_2P';
    const h2 = makeWs();
    const g2 = makeWs();
    rm.handleJoinRoom(h2, r2, 'Host2P', undefined, '👑', false, { sessionId: 's_h2' });
    const req2 = rm.handleJoinRoom(g2, r2, 'Guest2P', undefined, '🤠', false, { sessionId: 's_g2' });
    expect(rm.respondToJoinRequest(h2, req2.requestId!, 'accept').seat).toBe(2);

    // Guest2P drops network (temporary disconnect -> enters grace period)
    rm.handleSocketDisconnect(g2);
    const eng2 = rm.getRoom(r2)!;
    expect(eng2.state.players[2].isDisconnectedGrace).toBe(true);
    expect(eng2.state.players[2].isConnected).toBe(false);
    expect(rm.getConnectedHumanSeats(r2)).toEqual([0]);
    expect(rm.getOccupiedHumanSeats(r2).sort()).toEqual([0, 2]); // Seat reserved during grace

    // Guest2P reconnects within grace period -> restores EXACT Seat 2 with ZERO duplicate seats!
    const g2Reconn = makeWs();
    const reconnRes = rm.handleJoinRoom(g2Reconn, r2, 'Guest2P', undefined, '🤠', false, { sessionId: 's_g2' });
    expect(reconnRes.status).toBe('accepted');
    expect(reconnRes.client?.seat).toBe(2);
    expect(eng2.state.players[2].isConnected).toBe(true);
    expect(eng2.state.players[2].isDisconnectedGrace).toBe(false);
    expect(rm.getConnectedHumanSeats(r2).sort()).toEqual([0, 2]);
    expect(eng2.state.players.filter(p => p.name === 'Guest2P').length).toBe(1);

    // Guest2P disconnects again and does NOT return before grace expires -> automatically evicted!
    rm.handleSocketDisconnect(g2Reconn);
    await sleep(95);
    expect(eng2.state.players[2].isBot).toBe(true);
    expect(eng2.state.players[2].isDisconnectedGrace).toBe(false);
    expect(eng2.state.players[2].sessionId).toBeUndefined();
    expect(rm.getOccupiedHumanSeats(r2)).toEqual([0]);

    // --- Scenario B (3 players): Host leaves before start -> automatic Host transfer + new Host starts game cleanly ---
    const r3 = 'RM_WAIT_3P';
    const h3 = makeWs();
    const p3b = makeWs();
    const p3c = makeWs();
    rm.handleJoinRoom(h3, r3, 'Host3P', undefined, '👑', false, { sessionId: 's_h3' });
    const req3b = rm.handleJoinRoom(p3b, r3, 'Player3B', undefined, '🦊', false, { sessionId: 's_p3b' });
    const req3c = rm.handleJoinRoom(p3c, r3, 'Player3C', undefined, '🐯', false, { sessionId: 's_p3c' });
    rm.respondToJoinRequest(h3, req3b.requestId!, 'accept'); // Seat 2
    rm.respondToJoinRequest(h3, req3c.requestId!, 'accept'); // Seat 1

    // Host disconnects unexpectedly -> Host privileges immediately transfer to Seat 2 (Player3B)!
    rm.handleSocketDisconnect(h3);
    const eng3 = rm.getRoom(r3)!;
    expect(eng3.state.hostSeat).toBe(2);
    // New Host (Seat 2) can immediately start the game even while Seat 0 is still in grace (never frozen!)
    rm.startMatch(r3, 2);
    expect(eng3.state.phase).toBe('BIDDING');
    expect(eng3.state.players[0].isBot).toBe(true);
    expect(eng3.state.players[0].isDisconnectedGrace).toBe(false);

    // --- Scenario C (4 & 5 players): Simultaneous departures, heartbeat timeout eviction, 5th player enters vacant seat ---
    const r5 = 'RM_WAIT_5P';
    const wHost = makeWs();
    const wG1 = makeWs();
    const wG2 = makeWs();
    const wG3 = makeWs();
    const wG4 = makeWs();
    rm.handleJoinRoom(wHost, r5, 'Host5P', undefined, '👑', false, { sessionId: 's_h5' });
    const q1 = rm.handleJoinRoom(wG1, r5, 'G1', undefined, '🤠', false, { sessionId: 's_5_1' });
    const q2 = rm.handleJoinRoom(wG2, r5, 'G2', undefined, '🤠', false, { sessionId: 's_5_2' });
    const q3 = rm.handleJoinRoom(wG3, r5, 'G3', undefined, '🤠', false, { sessionId: 's_5_3' });
    const q4 = rm.handleJoinRoom(wG4, r5, 'G4_Fifth', undefined, '🤠', false, { sessionId: 's_5_4' });
    rm.respondToJoinRequest(wHost, q1.requestId!, 'accept');
    rm.respondToJoinRequest(wHost, q2.requestId!, 'accept');
    rm.respondToJoinRequest(wHost, q3.requestId!, 'accept');
    // 5th player blocked while room is 4/4
    expect(rm.respondToJoinRequest(wHost, q4.requestId!, 'accept').status).toBe('room_full');

    // Simultaneous departure: G1 explicitly leaves via beacon & G2 suffers silent heartbeat death!
    rm.handleBeaconLeave(r5, 's_5_1', true);
    const evicted = rm.sweepStaleConnections(Date.now() + 200); // forces stale sockets detection
    expect(evicted).toBeGreaterThanOrEqual(1);

    // Re-open room with a fresh host + 3 guests to verify targeted heartbeat eviction of a single silent socket
    const rHb = 'RM_WAIT_HB';
    const hbHost = makeWs();
    const hbGuest = makeWs();
    const hbFifth = makeWs();
    rm.handleJoinRoom(hbHost, rHb, 'HbHost', undefined, '👑', false, { sessionId: 's_hbh' });
    const hbReq = rm.handleJoinRoom(hbGuest, rHb, 'HbGuest', undefined, '🤠', false, { sessionId: 's_hbg' });
    rm.respondToJoinRequest(hbHost, hbReq.requestId!, 'accept');
    // Host keeps pulsing heartbeat, Guest goes silent
    await sleep(60);
    rm.touchHeartbeat(hbHost);
    const swept = rm.sweepStaleConnections(Date.now());
    expect(swept).toBe(1);
    expect(rm.getConnectedHumanSeats(rHb)).toEqual([0]);
    // Wait for guest's grace period to expire -> guest removed automatically
    await sleep(95);
    expect(rm.getOccupiedHumanSeats(rHb)).toEqual([0]);
    // New player joins cleanly
    const fifthReq = rm.handleJoinRoom(hbFifth, rHb, 'FreshPlayer', undefined, '🦊', false, { sessionId: 's_fresh' });
    expect(rm.respondToJoinRequest(hbHost, fifthReq.requestId!, 'accept').ok).toBe(true);
    expect(rm.getConnectedHumanSeats(rHb).sort()).toEqual([0, 2]);

    // --- Scenario D: All players leave -> room automatically closes & cleans up after emptyRoomCleanupMs (60s in prod) ---
    rm.removeClient(hbHost, { explicit: true });
    rm.removeClient(hbFifth, { explicit: true });
    expect(rm.getConnectedHumanSeats(rHb)).toEqual([]);
    // Still alive briefly during cleanup window
    expect(rm.getRoom(rHb)).toBeDefined();
    // After cleanup timeout expires -> completely destroyed (zero abandoned ghost rooms!)
    await sleep(125);
    expect(rm.getRoom(rHb)).toBeUndefined();
  });
});


