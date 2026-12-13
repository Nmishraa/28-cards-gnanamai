import { GameState, PlayerSeat, Card, PlayHint } from '../../../shared/types.js';
import { renderCardHTML, renderCardBackHTML, renderTrumpIndicatorHTML } from './cards-renderer.js';
import { canAskToRevealTrump, getLegalMoves } from '../../../shared/rules.js';
import { SEAT_NAMES, SUIT_SYMBOLS, SUIT_COLORS, MIN_BID } from '../../../shared/constants.js';
import { getPublicOrigin } from '../utils/platform.js';
import { escapeHtml } from '../utils/sanitize.js';

export interface TableCallbacks {
  onCardClick: (cardId: string) => void;
  onAskTrumpClick: () => void;
  onNextRoundClick: () => void;
  onRestartMatchClick: () => void;
  onExitClick?: () => void;
  onProceedTrumpClick?: () => void;
  onNextBidClick?: () => void;
  onShowTrumpHelp?: () => void;
  onStartMatchClick?: () => void;
  onShowBiddingRecap?: () => void;
  onStartBiddingClick?: () => void;
  onShowPreviousTrick?: (trickIndex?: number) => void;
  onSendEmoji?: (emoji: string) => void;
  onRequestHint?: () => void;
  onNextTournamentStage?: () => void;
  onApproveJoinRequest?: (requestId: string) => void;
  onDeclineJoinRequest?: (requestId: string) => void;
}

export class TableView {
  private mountEl: HTMLElement;
  private callbacks: TableCallbacks;
  private selectedCardId: string | null = null;
  private lastState: GameState | null = null;
  private lastSeat: PlayerSeat = 0;

  // Animation and discard state trackers (prevents duplicate/repeated animations)
  private animatedTrickCardIds = new Set<string>();
  private currentTrickNumber: number = 0;
  private currentRoundNumber: number = 0;
  private lastHandCount: number = 0;
  private isDiscardingInProgress: boolean = false;
  private discardTimeout: any = null;
  private canRevealTrump: boolean = false;
  private currentHint: PlayHint | null = null;
  private hintsEnabled: boolean = false;
  private announcementMode: 'minimal' | 'detailed' = 'minimal';
  private experienceLevel: 'beginner' | 'experienced' = 'beginner';
  private lastTrumpRevealedState: boolean = false;
  private lobbyAlertMessage: string = '';
  private lobbyAlertTimer: any = null;
  private autoFinalDiscardTimer: any = null;
  private lastAutoPlayedFinalCardKey: string = '';

  // 30-Second Bidding countdown for Human
  private biddingCountdownTimer: any = null;
  private biddingCountdownSeconds: number = 30;
  private lastBiddingTurnSeat: PlayerSeat | null = null;
  private lastBidsHistoryLength: number = -1;

  // Turn announcement delay (show player turn name first, then start countdown timer)
  private turnStartDelayTimer: any = null;

  // Full-Screen "Next Player's Turn" transition overlay state
  private lastActiveTurnSeat: PlayerSeat | null = null;
  private lastActivePhase: string | null = null;
  private lastActiveTrickNumber: number = 0;
  private turnTransitionTimeout: any = null;

  // 5-Second Bot Bidding countdown
  private botBiddingTimer: any = null;
  private botBiddingSeconds: number = 5;
  private lastBotBiddingSeat: PlayerSeat | null = null;

  // 5-Second Bidding Review countdown
  private trumpCountdownTimer: any = null;
  private trumpCountdownSeconds: number = 5;
  private hasTrumpReviewTriggered: boolean = false;

  constructor(mountEl: HTMLElement, callbacks: TableCallbacks) {
    this.mountEl = mountEl;
    this.callbacks = callbacks;
  }

  public render(state: GameState, mySeat: PlayerSeat = 0): void {
    this.lastState = state;
    this.lastSeat = mySeat;

    // Reset discarding lock when turn shifts or South's card has been accepted into trick
    if (state.currentTurnSeat !== mySeat || (state.currentTrick && state.currentTrick.cards.some(c => c.seat === mySeat))) {
      this.isDiscardingInProgress = false;
      if (this.discardTimeout) {
        clearTimeout(this.discardTimeout);
        this.discardTimeout = null;
      }
      if (this.autoFinalDiscardTimer) {
        clearTimeout(this.autoFinalDiscardTimer);
        this.autoFinalDiscardTimer = null;
      }
    }
    if (state.phase === 'BIDDING' || state.roundNumber !== this.currentRoundNumber) {
      this.lastAutoPlayedFinalCardKey = '';
      if (this.autoFinalDiscardTimer) {
        clearTimeout(this.autoFinalDiscardTimer);
        this.autoFinalDiscardTimer = null;
      }
    }

    // Reset animated trick cards when a new trick or new round begins
    const trickNum = state.currentTrick?.trickNumber || 0;
    const roundNum = state.roundNumber || 0;
    if (trickNum !== this.currentTrickNumber || roundNum !== this.currentRoundNumber) {
      this.currentTrickNumber = trickNum;
      this.currentRoundNumber = roundNum;
      this.animatedTrickCardIds.clear();
    }

    // 30-Second Bidding countdown for human players, 5-Second Bidding countdown for bots
    // "write player's turn , like A's turn and after that onnly start timer"
    if (state.phase === 'BIDDING') {
      const isBiddingStarted = state.biddingStarted !== false || state.bidsHistory.length > 0;
      if (!isBiddingStarted) {
        this.clearBiddingCountdown();
        this.clearBotBiddingCountdown();
        this.clearTurnDelayTimer();
      } else {
        const currentBidder = state.players[state.biddingTurnSeat];
        const isHumanTurn = currentBidder && !currentBidder.isBot;
        const currentSeat = state.biddingTurnSeat;
        const bidsLength = state.bidsHistory.length;

        const isNewBiddingTurn = this.lastBiddingTurnSeat !== currentSeat || this.lastBidsHistoryLength !== bidsLength;
        this.lastBiddingTurnSeat = currentSeat;
        this.lastBidsHistoryLength = bidsLength;

        if (isNewBiddingTurn) {
          this.clearBiddingCountdown();
          this.clearBotBiddingCountdown();
          this.clearTurnDelayTimer();

          if (isHumanTurn) {
            this.biddingCountdownSeconds = 30;
          } else {
            this.botBiddingSeconds = 5;
          }

          // Write player's turn immediately; only bots get timer
          this.turnStartDelayTimer = setTimeout(() => {
            this.turnStartDelayTimer = null;
            if (isHumanTurn) {
              // Real players do not get timer; let them think and play
            } else {
              this.startBotBiddingCountdown(currentSeat);
            }
          }, 2000);
        } else if (!this.biddingCountdownTimer && !this.botBiddingTimer && !this.turnStartDelayTimer) {
          if (isHumanTurn) {
            // Real players do not get timer
          } else {
            this.startBotBiddingCountdown(currentSeat);
          }
        }
      }
    } else {
      this.clearBiddingCountdown();
      this.clearBotBiddingCountdown();
      this.clearTurnDelayTimer();
    }

    // Ensure any full-screen overlay is dismissed (turn is displayed strictly in that screen only)
    this.dismissNextPlayerTurnTransition();

    const isBiddingActive = state.phase === 'BIDDING'
      ? (state.biddingStarted !== false || state.bidsHistory.length > 0)
      : false;

    const isMyTurn = state.currentTurnSeat === mySeat;
    const myPlayer = state.players[mySeat];
    const myHand = myPlayer.hand || [];

    // Detect if this is a fresh deal (dealing phase) vs standard trick play
    const isNewDeal = myHand.length > this.lastHandCount;
    this.lastHandCount = myHand.length;

    // Reset selection and discard guard if turn passed or card played
    if (!isMyTurn || !myHand.some(c => c.id === this.selectedCardId)) {
      this.selectedCardId = null;
      this.isDiscardingInProgress = false;
    }

    // Calculate legal cards for player
    let legalCards: Card[] = [];

    if (state.phase === 'PLAYING' && isMyTurn) {
      legalCards = getLegalMoves(myHand, state.currentTrick, state.trump, false);
      this.canRevealTrump = canAskToRevealTrump(myHand, state.currentTrick, state.trump, mySeat);
    } else {
      this.canRevealTrump = false;
    }
    const canReveal = this.canRevealTrump;

    // Selected card details
    const selectedCard = this.selectedCardId
      ? myHand.find(c => c.id === this.selectedCardId)
      : null;
    const isSelectedPlayable = selectedCard
      ? legalCards.some(lc => lc.id === selectedCard.id)
      : false;

    // Relative seating perspective: The local player is ALWAYS sitting at the bottom of the table
    const bottomSeat: PlayerSeat = mySeat;
    const topSeat: PlayerSeat = ((mySeat + 2) % 4) as PlayerSeat;
    const leftSeat: PlayerSeat = ((mySeat + 3) % 4) as PlayerSeat;
    const rightSeat: PlayerSeat = ((mySeat + 1) % 4) as PlayerSeat;

    const bottomPlayer = state.players[bottomSeat];
    const topPlayer = state.players[topSeat];
    const leftPlayer = state.players[leftSeat];
    const rightPlayer = state.players[rightSeat];

    const myTeamId = state.players[mySeat]?.team ?? 0;
    const oppTeamId = 1 - myTeamId;

    // Current bid info (use clean format to prevent truncation on mobile screens while avoiding double parens)
    const highestBidder = state.highestBidderSeat !== undefined ? state.players[state.highestBidderSeat] : null;
    const isHighestBidderMe = state.highestBidderSeat === mySeat;
    const isHighestBidderPartner = state.highestBidderSeat === topSeat;
    const bidderName = highestBidder
      ? (isHighestBidderMe
        ? 'You'
        : (isHighestBidderPartner
          ? (highestBidder.name.includes('Partner') ? highestBidder.name : `${highestBidder.name} (Partner)`)
          : highestBidder.name))
      : '';
    const bidText = highestBidder
      ? `${state.currentHighestBid} pts • ${bidderName}`
      : `None (Min ${MIN_BID})`;

    const isNorthTurn = state.phase === 'BIDDING' ? (isBiddingActive && state.biddingTurnSeat === topSeat) : state.currentTurnSeat === topSeat;
    const isWestTurn = state.phase === 'BIDDING' ? (isBiddingActive && state.biddingTurnSeat === leftSeat) : state.currentTurnSeat === leftSeat;
    const isEastTurn = state.phase === 'BIDDING' ? (isBiddingActive && state.biddingTurnSeat === rightSeat) : state.currentTurnSeat === rightSeat;
    const isSouthTurn = state.phase === 'BIDDING' ? (isBiddingActive && state.biddingTurnSeat === bottomSeat) : state.currentTurnSeat === bottomSeat;

    // Active player and turn detection for prominent status ticker
    const activeSeat = state.phase === 'BIDDING' ? state.biddingTurnSeat : state.currentTurnSeat;
    const activePlayer = state.players[activeSeat];
    const isBotActive = activePlayer?.isBot;
    const isMyActiveTurn = activeSeat === mySeat;

    const hostSeat = state.hostSeat ?? 0;
    const isSolo = !state.roomId || state.roomId === 'SOLO_ROOM' || state.roomId.startsWith('solo') || state.settings?.mode === 'SINGLE_PLAYER';
    const isHost = isSolo || mySeat === hostSeat;
    const hostPlayer = state.players[hostSeat];
    const hostName = hostPlayer ? hostPlayer.name : 'Host';

    // Detect single-shot trump reveal flip animation trigger
    const justRevealedTrumpNow = Boolean(!this.lastTrumpRevealedState && state.trump?.isRevealed);
    this.lastTrumpRevealedState = Boolean(state.trump?.isRevealed);

    // Clear hint once turn passes away from local player
    if (!isMyTurn || state.phase !== 'PLAYING') {
      this.currentHint = null;
    }

    const diffLabel = state.settings?.difficulty === 'hard' ? 'Hard AI' : (state.settings?.difficulty === 'easy' ? 'Easy AI' : 'Med AI');
    const getSeatRoleChip = (p: any) =>
      p.isBot
        ? `<span class="seat-role-chip is-ai" title="Computer AI (${diffLabel})">🤖 ${diffLabel}</span>`
        : '';

    const tournamentStageBadge = state.settings?.isTournament
      ? `<span class="tournament-stage-pill">🏆 ${state.settings.tournamentStage === 3 ? 'FINAL' : (state.settings.tournamentStage === 2 ? 'SEMIFINAL' : 'QUARTERFINAL')}</span>`
      : '';

    const trumpIndicatorMarkup = renderTrumpIndicatorHTML(state.trump.suit, state.trump.isRevealed, state.trump.card, canReveal)
      .replace('trump-indicator-box revealed', justRevealedTrumpNow ? 'trump-indicator-box revealed trump-just-revealed' : 'trump-indicator-box revealed');

    const showEmojiBar = state.phase === 'PLAYING' || state.phase === 'BIDDING' || state.phase === 'TRICK_RESOLVE' || state.phase === 'ROUND_RESOLVE';

    this.mountEl.innerHTML = `
      <div class="casino-table ${state.phase === 'BIDDING' ? 'phase-bidding' : ''} ${state.phase === 'LOBBY' ? 'phase-lobby' : ''}" id="game-felt-table">
        <!-- Top HUD: Game Points, Bidding & Trump Indicator -->
        <div class="table-top-hud">
          <div class="hud-row-top">
            <div class="hud-score-card">
              <div class="hud-team-row">
                <span class="hud-team-name team-gold">🛡️ Us<span class="team-extra"> (${myTeamId === 0 ? 'S+N' : 'E+W'})</span>:</span>
                <span class="hud-pts">${state.teams[myTeamId].currentRoundPoints} / 28 pts</span>
                <span class="hud-pegs">(Match: ${state.teams[myTeamId].gamePoints >= 0 ? '+' : ''}${state.teams[myTeamId].gamePoints})</span>
              </div>
              <div class="hud-team-row">
                <span class="hud-team-name team-red">⚔️ Them<span class="team-extra"> (${myTeamId === 0 ? 'E+W' : 'S+N'})</span>:</span>
                <span class="hud-pts">${state.teams[oppTeamId].currentRoundPoints} / 28 pts</span>
                <span class="hud-pegs">(Match: ${state.teams[oppTeamId].gamePoints >= 0 ? '+' : ''}${state.teams[oppTeamId].gamePoints})</span>
              </div>
            </div>

            <div class="hud-exit-wrap" style="display: flex; align-items: center; gap: 6px;">
              ${state.roomId && state.roomId !== 'SOLO_ROOM' && !state.roomId.startsWith('solo') && state.phase !== 'LOBBY' ? `
                <button class="btn-hud-share" id="btn-hud-share-room" type="button" title="Copy Table Room ${state.roomId} Invite Link" aria-label="Copy Room Link">
                  🔗 <span class="room-pill-code">${state.roomId}</span>
                </button>
              ` : ''}
              <button class="btn-table-exit" id="btn-table-exit-action" type="button" title="Exit Table / Reset Match" aria-label="Exit Game">
                🚪 <span class="exit-text">Exit</span>
              </button>
            </div>
          </div>

          <div class="hud-row-bottom">
            <div class="hud-bid-card" id="btn-hud-bid-card" role="button" tabindex="0" title="Tap to view Round Bidding Recap in another page">
              <span class="hud-round-label">Round ${state.roundNumber} • ${state.phase === 'BIDDING' ? 'Bidding' : `Trick ${state.currentTrick.trickNumber || 1}/8`} ${tournamentStageBadge}</span>
              <div class="hud-bid-row">
                <span class="hud-label">Bid:</span>
                <span class="hud-bid-val">${bidText}</span>
              </div>
            </div>

            <div class="hud-right-actions" style="display: flex; align-items: center; gap: 6px; justify-content: flex-end;">
              ${state.completedTricks && state.completedTricks.length > 0 ? `
                <button class="btn-hud-recap btn-hud-prev-trick" id="btn-hud-prev-trick" type="button" title="View Previous Trick History (${state.completedTricks.length} completed)" aria-label="Previous Trick History">
                  <span>🃏 Previous Trick</span>
                </button>
              ` : ''}
              <button class="btn-hud-recap" id="btn-hud-bidding-recap" type="button" title="View Round Bidding Recap in another page" aria-label="Bidding Recap">
                <span>📜 Recap</span>
              </button>
              <div class="hud-trump-container" id="hud-trump-mount" role="button" tabindex="0" title="Trump Indicator (Tap for info or to reveal)">
                ${trumpIndicatorMarkup}
              </div>
            </div>
          </div>
        </div>

        <!-- 4 Player Seats Around The Table -->

        <!-- NORTH (Partner across table - Non-overlapping horizontal meta layout) -->
        <div class="player-seat seat-north team-us ${isNorthTurn ? 'is-turn' : ''}" data-seat-id="${topSeat}">
          <div class="north-meta-row">
            <div class="player-avatar-box">
              <span class="player-avatar">${topPlayer.avatar}</span>
              ${state.dealerSeat === topSeat ? '<span class="dealer-badge">D</span>' : ''}
            </div>
            <div class="north-info-col">
              <div class="north-name-line">
                <span class="player-name">${escapeHtml(topPlayer.name)}</span>
                ${(topPlayer.id.startsWith('usr_') && topPlayer.isBot) || !topPlayer.isConnected ? `<span class="player-bot-tag" title="${topPlayer.replacedPlayerName ? `Bot taking over for ${topPlayer.replacedPlayerName}` : 'Bot is playing for this player'}">🤖 Bot</span>` : getSeatRoleChip(topPlayer)}
                <span class="partner-team-pill">🛡️ Partner</span>
              </div>
              ${this.getSeatTurnBadge(topSeat, state)}
            </div>
          </div>
          <div class="player-hand-backs north-hand">
            ${topPlayer.hand.map((_, idx) => renderCardBackHTML('', `mini-card ${isNewDeal ? 'animate-deal' : ''}`, `--card-deal-index: ${idx};`)).join('')}
          </div>
        </div>

        <!-- WEST (Opponent Left) -->
        <div class="player-seat seat-west team-them ${isWestTurn ? 'is-turn' : ''}" data-seat-id="${leftSeat}">
          <div class="player-avatar-box">
            <span class="player-avatar">${leftPlayer.avatar}</span>
            ${state.dealerSeat === leftSeat ? '<span class="dealer-badge">D</span>' : ''}
          </div>
          <div class="player-name">${escapeHtml(leftPlayer.name)}${(leftPlayer.id.startsWith('usr_') && leftPlayer.isBot) || !leftPlayer.isConnected ? ` <span class="player-bot-tag" title="${leftPlayer.replacedPlayerName ? `Bot taking over for ${escapeHtml(leftPlayer.replacedPlayerName)}` : 'Bot is playing'}">🤖 Bot</span>` : ''}</div>
          ${!((leftPlayer.id.startsWith('usr_') && leftPlayer.isBot) || !leftPlayer.isConnected) ? `<div class="seat-role-row">${getSeatRoleChip(leftPlayer)}</div>` : ''}
          <span class="them-team-pill" style="display: none !important;">⚔️ Them</span>
          ${this.getSeatTurnBadge(leftSeat, state)}
          <div class="player-hand-backs west-hand">
            ${leftPlayer.hand.map((_, idx) => renderCardBackHTML('', `mini-card-vert ${isNewDeal ? 'animate-deal' : ''}`, `--card-deal-index: ${idx};`)).join('')}
          </div>
        </div>

        <!-- EAST (Opponent Right) -->
        <div class="player-seat seat-east team-them ${isEastTurn ? 'is-turn' : ''}" data-seat-id="${rightSeat}">
          <div class="player-avatar-box">
            <span class="player-avatar">${rightPlayer.avatar}</span>
            ${state.dealerSeat === rightSeat ? '<span class="dealer-badge">D</span>' : ''}
          </div>
          <div class="player-name">${escapeHtml(rightPlayer.name)}${(rightPlayer.id.startsWith('usr_') && rightPlayer.isBot) || !rightPlayer.isConnected ? ` <span class="player-bot-tag" title="${rightPlayer.replacedPlayerName ? `Bot taking over for ${escapeHtml(rightPlayer.replacedPlayerName)}` : 'Bot is playing'}">🤖 Bot</span>` : ''}</div>
          ${!((rightPlayer.id.startsWith('usr_') && rightPlayer.isBot) || !rightPlayer.isConnected) ? `<div class="seat-role-row">${getSeatRoleChip(rightPlayer)}</div>` : ''}
          <span class="them-team-pill" style="display: none !important;">⚔️ Them</span>
          ${this.getSeatTurnBadge(rightSeat, state)}
          <div class="player-hand-backs east-hand">
            ${rightPlayer.hand.map((_, idx) => renderCardBackHTML('', `mini-card-vert ${isNewDeal ? 'animate-deal' : ''}`, `--card-deal-index: ${idx};`)).join('')}
          </div>
        </div>

        <!-- CENTER FELT: Trick Arena -->
        <div class="trick-arena">
          <div class="trick-center-spot">
            ${this.renderTrickCards(state)}
          </div>
        </div>

        <!-- SOUTH (Local Player / You at Bottom of Table) -->
        <div class="player-seat seat-south team-us ${isSouthTurn ? 'is-turn' : ''}" data-seat-id="${bottomSeat}">
          <!-- Turn Action Bar: Dedicated to action buttons only so all buttons are prominently visible -->
          <div class="south-actions-bar">
            ${this.currentHint && state.phase === 'PLAYING' && isMyTurn ? `
              <div class="hint-floating-banner" id="active-hint-banner" role="status">
                <span>💡</span>
                <span>${this.currentHint.reason}</span>
              </div>
            ` : ''}

            ${!state.trump.isRevealed && state.phase === 'PLAYING' && isMyTurn ? `
              <button class="btn-action-reveal-trump ${canReveal ? 'can-reveal' : 'must-follow'}" id="btn-reveal-trump-action" type="button" aria-label="Ask to reveal trump suit" title="${canReveal ? 'You have no cards in hand of the led suit! Click to reveal Trump.' : (state.currentTrick?.cards.length === 0 ? 'Lead a card to start the trick' : `You hold ${state.currentTrick?.leadSuit || 'the led suit'}! Under 28 rules, you must follow suit.`)}">
                <span>${canReveal ? '🔓' : '🔒'}</span>
                <span>${canReveal ? 'Ask to Reveal Trump' : (state.currentTrick?.cards.length === 0 ? 'Lead a Card' : `Must Follow ${state.currentTrick?.leadSuit || 'Suit'}`)}</span>
              </button>
            ` : ''}

            ${state.phase === 'PLAYING' && isMyTurn && !this.currentHint ? `
              <button class="btn-action-hint" id="btn-request-hint" type="button" aria-label="Get Playing Hint" title="Show suggested best card and reason">
                <span>💡</span>
                <span>Hint</span>
              </button>
            ` : ''}

            ${(state.phase === 'PLAYING' || state.phase === 'BIDDING') && !this.currentHint ? `
              <div class="beginner-scoring-chip" id="beginner-scoring-chip" aria-label="Card points guide: Jack 3, Nine 2, Ace 1, Ten 1">
                <span>📘</span>
                <span>J=3 • 9=2 • A=1 • 10=1</span>
              </div>
            ` : ''}

            ${isSelectedPlayable && selectedCard ? `
              <button class="btn-action-play-selected" id="btn-play-selected-action" type="button" aria-label="Play selected card">
                <span>🃏</span>
                <span>Play ${selectedCard.rank}${SUIT_SYMBOLS[selectedCard.suit]}</span>
              </button>
            ` : ''}

            ${state.completedTricks && state.completedTricks.length > 0 && (state.phase === 'PLAYING' || state.phase === 'ROUND_RESOLVE') ? `
              <button class="btn-action-prev-trick" id="btn-action-prev-trick" type="button" aria-label="View Previous Trick">
                <span>🃏 Previous Trick (${state.completedTricks.length}/8)</span>
              </button>
            ` : ''}

            ${state.phase === 'ROUND_RESOLVE' ? (
              isHost ? `
                <button class="btn-action-next-round" id="btn-next-round-action" type="button" aria-label="Start next round">
                  <span>Start Next Round</span>
                </button>
              ` : `
                <div class="guest-waiting-pill">
                  <span class="live-pulse-dot gold"></span>
                  <span>Waiting for host (${hostName}) to start next round...</span>
                </div>
              `
            ) : ''}

            ${state.phase === 'MATCH_OVER' ? (
              isHost ? `
                <button class="btn-action-next-round" id="btn-restart-match-action" type="button" aria-label="Play new match">
                  <span>Play New Match</span>
                </button>
              ` : `
                <div class="guest-waiting-pill">
                  <span class="live-pulse-dot gold"></span>
                  <span>Waiting for host (${hostName}) to restart match...</span>
                </div>
              `
            ) : ''}
          </div>

          <!-- Overlapping Horizontal Fan -->
          <div class="player-hand-interactive ${state.phase === 'BIDDING' ? 'bidding-hand' : ''}" id="player-hand-container" data-card-count="${myHand.length}">
            ${myHand.map((card, idx) => {
      const isPlayable = legalCards.some(lc => lc.id === card.id);
      const isSelected = this.selectedCardId === card.id;
      const isHinted = Boolean(this.experienceLevel === 'beginner' && this.currentHint?.cardId === card.id && isPlayable);
      const dealClass = isNewDeal ? 'animate-deal' : '';
      const extraClass = [dealClass, isHinted ? 'is-hint-suggested' : ''].filter(Boolean).join(' ');
      return renderCardHTML(card, {
        isPlayable,
        isSelected,
        extraClass,
        style: `--card-deal-index: ${idx};`
      });
    }).join('')}
          </div>

          <!-- South Player Info with compact Turn Badge -->
          <div class="south-info-row">
            <div class="player-avatar-box">
              <span class="player-avatar">${bottomPlayer.avatar}</span>
              ${state.dealerSeat === bottomSeat ? '<span class="dealer-badge">D</span>' : ''}
            </div>
            <div class="player-name">${escapeHtml(bottomPlayer.name)} (You)</div>
            <span class="partner-team-pill">🛡️ Partner</span>
            ${isSouthTurn && this.announcementMode === 'detailed' ? '<span class="seat-turn-pill-short">👉 Your Turn</span>' : ''}
            <span class="card-count-badge">${myHand.length} cards</span>
          </div>
        </div>
      </div>
    `;

    this.attachEventListeners();
  }

  private renderTrickCards(state: GameState): string {
    // 1. ROUND OR MATCH COMPLETE: Show Victory, Rewards & Ask for Next Round
    if (state.phase === 'ROUND_RESOLVE' || state.phase === 'MATCH_OVER') {
      const mySeat = this.lastSeat ?? 0;
      const hostSeat = state.hostSeat ?? 0;
      const isSolo = !state.roomId || state.roomId === 'SOLO_ROOM' || state.roomId.startsWith('solo') || state.settings?.mode === 'SINGLE_PLAYER';
      const isHost = isSolo || mySeat === hostSeat;
      const hostPlayer = state.players[hostSeat];
      const hostName = hostPlayer ? hostPlayer.name : 'Host';
      const isMatchOver = state.phase === 'MATCH_OVER';
      const lastResult = state.roundResults[state.roundResults.length - 1];
      const isUsWinner = lastResult
        ? lastResult.biddingTeamId === 0 ? lastResult.bidderSuccess : !lastResult.bidderSuccess
        : (state.winnerTeamId === 0);

      // Reward Calculation & Storage
      let coinsWon = isUsWinner ? 350 : 100;
      if (isMatchOver && isUsWinner) coinsWon += 1000;
      let currentCoins = 1000;
      if (typeof localStorage !== 'undefined') {
        const stored = parseInt(localStorage.getItem('28cards_coins') || '1000', 10);
        currentCoins = (isNaN(stored) ? 1000 : stored) + coinsWon;
        localStorage.setItem('28cards_coins', currentCoins.toString());
      }

      const winnerTitle = isMatchOver
        ? (isUsWinner ? '🏆 MATCH CHAMPION! YOU WON!' : '🛡️ MATCH OVER! Opponents Won!')
        : (isUsWinner ? '🎉 VICTORY! Your Team Won Round!' : '🛡️ Opponents Won This Round');

      const pointsUs = state.teams[0].currentRoundPoints;
      const pointsThem = state.teams[1].currentRoundPoints;
      const matchUs = state.teams[0].gamePoints;
      const matchThem = state.teams[1].gamePoints;
      const targetPts = state.settings?.targetGamePoints || 6;
      const pctUs = Math.max(0, Math.min(100, Math.round((Math.max(0, matchUs) / targetPts) * 100)));
      const remainingUs = Math.max(0, targetPts - matchUs);
      const momentumLine = isMatchOver
        ? (isUsWinner ? '🔥 Unstoppable! Ready to defend your crown in a rematch?' : '⚡ Tough battle! Jump into a rematch and take the crown back!')
        : (remainingUs === 1
          ? `🔥 Match Point! Just 1 more point to win the match!`
          : (isUsWinner
            ? `🔥 Great momentum! ${remainingUs} pts to Match Victory (+${targetPts}).`
            : (matchUs >= matchThem - 1
              ? '⚡ Neck and neck — one strong bid flips the match!'
              : '🎯 Fresh deal next round — a 20+ bid brings you right back!')));
      const bidderName = lastResult ? state.players[lastResult.bidderSeat].name : 'Bidder';
      const bidAmount = lastResult ? lastResult.bidAmount : state.currentHighestBid;

      return `
        <div class="round-victory-card ${isUsWinner ? 'victory' : 'defeat'}">
          <div class="victory-header">
            <span class="victory-icon">${isUsWinner ? '🏆' : '⚔️'}</span>
            <h3 class="victory-title">${winnerTitle}</h3>
          </div>

          <div class="victory-summary-box">
            <div class="victory-bid-line">
              Target Bid: <strong>${bidAmount} pts</strong> • ${bidderName}
            </div>
            <div class="victory-scores-row">
              <div class="victory-team-pill us ${isUsWinner ? 'winner' : ''}">
                <span class="pill-name">🛡️ Us (S+N):</span>
                <span class="pill-pts">${pointsUs} pts</span>
              </div>
              <div class="victory-team-pill them ${!isUsWinner ? 'winner' : ''}">
                <span class="pill-name">⚔️ Them (E+W):</span>
                <span class="pill-pts">${pointsThem} pts</span>
              </div>
            </div>
          </div>

          <!-- Match Race Progress & Momentum Callout -->
          <div class="victory-momentum-box">
            <div class="victory-race-row">
              <span>Race to +${targetPts}: <strong>Us ${matchUs >= 0 ? '+' : ''}${matchUs}</strong> vs <strong>Them ${matchThem >= 0 ? '+' : ''}${matchThem}</strong></span>
              <span class="victory-race-pct">${pctUs}%</span>
            </div>
            <div class="victory-race-track">
              <div class="victory-race-fill" style="width: ${pctUs}%;"></div>
            </div>
            <div class="victory-momentum-text">${momentumLine}</div>
          </div>

          <!-- Rewards Box -->
          <div class="victory-rewards-container">
            <div class="reward-item gold">
              <span class="reward-icon">🪙</span>
              <div class="reward-details">
                <span class="reward-amount">+${coinsWon} Coins</span>
                <span class="reward-balance">Balance: ${currentCoins.toLocaleString()}</span>
              </div>
            </div>
            <div class="reward-item xp">
              <span class="reward-icon">⭐</span>
              <div class="reward-details">
                <span class="reward-amount">+${isUsWinner ? '150' : '50'} XP</span>
                <span class="reward-balance">Master of 28</span>
              </div>
            </div>
          </div>

          <!-- Action Button: Ask for another round or Tournament progression -->
          <div class="victory-actions">
            ${isMatchOver ? (
              isHost ? `
                ${state.settings?.isTournament && isUsWinner && (state.settings.tournamentStage || 1) < 3 ? `
                  <button class="btn-celebration-next" id="btn-center-next-tournament" type="button" aria-label="Advance to Next Tournament Round">
                    <span>🏆 Advance to ${state.settings.tournamentStage === 2 ? 'Championship Final' : 'Semifinal'} →</span>
                  </button>
                ` : `
                  <button class="btn-celebration-next restart" id="btn-center-restart-match" type="button" aria-label="Play New Match">
                    <span>🔄 Rematch — Play Again</span>
                  </button>
                `}
              ` : `
                <div class="lobby-guest-waiting-box">
                  <span class="live-pulse-dot gold"></span>
                  <span>Waiting for host (<strong>${hostName}</strong>) to start rematch...</span>
                </div>
              `
            ) : (
              isHost ? `
                <button class="btn-celebration-next" id="btn-center-next-round" type="button" aria-label="Start Next Round">
                  <span>Play Another Round (Round ${state.roundNumber + 1})</span>
                </button>
              ` : `
                <div class="lobby-guest-waiting-box">
                  <span class="live-pulse-dot gold"></span>
                  <span>Waiting for host (<strong>${hostName}</strong>) to start next round...</span>
                </div>
              `
            )}
            ${isMatchOver ? `
              <div style="margin-top: 8px; display: flex; justify-content: center;">
                <a
                  class="btn-share-option btn-share-whatsapp"
                  id="btn-victory-share-wa"
                  style="padding: 8px 16px; font-size: 0.82rem;"
                  href="https://wa.me/?text=${encodeURIComponent((isUsWinner ? '🏆 Won' : '🃏 Played') + ' a match in 28 Cards-Gnanamai (' + pointsUs + ' vs ' + pointsThem + ' pts)! Play free: https://28count.gnanamai.com/')}"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Share Match Results"
                >
                  <span class="share-icon">🏆</span>
                  <span>Share Match Result</span>
                </a>
              </div>
            ` : ''}
          </div>
        </div>
      `;
    }

    if (state.phase === 'LOBBY') {
      return this.renderLobbyWidget(state, this.lastSeat);
    }

    if (state.phase === 'BIDDING') {
      // Center felt is the visual centerpiece: render concise bidding card in the center
      return this.renderBiddingWidget(state, this.lastSeat);
    }

    if (state.phase === 'TRUMP_SELECTION') {
      const selector = state.players[state.currentTurnSeat];
      const isMe = selector.seat === this.lastSeat;

      return `
        <div class="empty-trick-placeholder trump-selection-placeholder ${isMe ? 'is-my-trump-turn' : ''}" id="btn-center-trump-action" role="${isMe ? 'button' : 'status'}" tabindex="${isMe ? '0' : '-1'}" title="${isMe ? 'Click to choose secret trump' : `${selector.name} choosing trump`}">
          <div class="trick-placeholder-badge">
            <span class="trick-badge-dot trump"></span>
            <span>Trump Selection</span>
          </div>
          <div class="trick-placeholder-title">
            <span class="turn-hand-icon">👑</span>
            <span class="turn-title-text">${isMe ? 'CHOOSE SECRET TRUMP' : `${selector.name.toUpperCase()} CHOOSING TRUMP`}</span>
          </div>
          <div class="trick-placeholder-subtitle">
            ${isMe ? '👆 Tap here or choose a card from your hand' : `Waiting for ${selector.name} to pick secret trump...`}
          </div>
        </div>
      `;
    }

    const trick = state.currentTrick;

    if (!trick || trick.cards.length === 0) {
      if (this.announcementMode === 'minimal') {
        return '';
      }
      const currentTurnPlayer = state.players[state.currentTurnSeat];
      const isMyTurn = state.currentTurnSeat === this.lastSeat;
      const turnLabel = isMyTurn ? 'Your' : `${currentTurnPlayer?.name || 'Player'}'s`;
      const trickNumber = trick?.trickNumber || 1;
      const turnClass = isMyTurn ? 'is-my-lead-turn' : 'is-other-lead-turn';

      return `
        <div class="empty-trick-placeholder ${turnClass}" id="empty-trick-placeholder">
          <div class="trick-placeholder-badge">
            <span class="trick-badge-dot"></span>
            <span>Trick #${trickNumber} of 8</span>
          </div>
          <div class="trick-placeholder-title">
            <span class="turn-hand-icon">👉</span>
            <span class="turn-title-text">${isMyTurn ? 'YOUR TURN' : `${turnLabel.toUpperCase()} TURN`}</span>
          </div>
          <div class="trick-placeholder-subtitle">
            ${isMyTurn ? '👆 Tap a card in hand to lead' : `Waiting for ${currentTurnPlayer?.name || 'Player'} to lead...`}
          </div>
        </div>
      `;
    }

    // Check if trick is won / resolving to trigger 4-card fly animation to the winning player
    const isTrickComplete = trick.cards.length === 4;
    const isTrickResolving = state.phase === 'TRICK_RESOLVE' || isTrickComplete;
    const winnerSeat = trick.winnerSeat ?? (isTrickResolving && state.lastCompletedTrick ? state.lastCompletedTrick.winnerSeat : undefined);

    let winnerFlyClass = '';
    if (isTrickResolving && winnerSeat !== undefined) {
      const mySeat = this.lastSeat ?? 0;
      const bottomSeat = mySeat;
      const topSeat = ((mySeat + 2) % 4) as PlayerSeat;
      const leftSeat = ((mySeat + 3) % 4) as PlayerSeat;
      const rightSeat = ((mySeat + 1) % 4) as PlayerSeat;

      const winnerDirections: Record<PlayerSeat, string> = {
        [bottomSeat]: 'fly-to-south',
        [rightSeat]: 'fly-to-east',
        [topSeat]: 'fly-to-north',
        [leftSeat]: 'fly-to-west'
      };
      winnerFlyClass = winnerDirections[winnerSeat] || '';
    }

    const mySeat = this.lastSeat ?? 0;
    const bottomSeat = mySeat;
    const topSeat = ((mySeat + 2) % 4) as PlayerSeat;
    const leftSeat = ((mySeat + 3) % 4) as PlayerSeat;
    const rightSeat = ((mySeat + 1) % 4) as PlayerSeat;

    const cardsHTML = trick.cards.map(pc => {
      const seatPositions: Record<PlayerSeat, string> = {
        [bottomSeat]: 'trick-pos-south',
        [rightSeat]: 'trick-pos-east',
        [topSeat]: 'trick-pos-north',
        [leftSeat]: 'trick-pos-west'
      };
      const posClass = seatPositions[pc.seat];
      const player = state.players[pc.seat];
      let playerName = player.name;
      if (pc.seat === topSeat) {
        playerName = 'Partner';
      } else if (pc.seat === leftSeat) {
        playerName = player.isBot || playerName.includes('West') ? 'West' : (playerName.length > 6 ? playerName.slice(0, 5) : playerName);
      } else if (pc.seat === rightSeat) {
        playerName = player.isBot || playerName.includes('East') ? 'East' : (playerName.length > 6 ? playerName.slice(0, 5) : playerName);
      }
      const isUs = pc.seat === bottomSeat || pc.seat === topSeat;
      const teamClass = isUs ? 'team-us' : 'team-them';

      // Ensure each card plays its discard animation EXACTLY ONCE per trick
      const alreadyAnimated = this.animatedTrickCardIds.has(pc.card.id);
      const animationClass = alreadyAnimated ? '' : 'just-discarded';
      if (!alreadyAnimated) {
        this.animatedTrickCardIds.add(pc.card.id);
      }

      const isWinningCard = Boolean(isTrickResolving && winnerSeat !== undefined && pc.seat === winnerSeat);

      return `
        <div class="played-trick-wrapper ${posClass} ${teamClass} ${animationClass} ${winnerFlyClass} ${isWinningCard ? 'is-trick-winner' : ''}" data-card-id="${pc.card.id}" data-seat="${pc.seat}">
          ${isWinningCard && this.announcementMode === 'detailed' ? '<span class="trick-winner-crown">👑 WIN</span>' : ''}
          <span class="trick-player-label ${teamClass}">
            <span class="trick-label-avatar">${player.avatar}</span>
            <span class="trick-label-name">${playerName}</span>
          </span>
          ${renderCardHTML(pc.card, { extraClass: 'in-trick' })}
        </div>
      `;
    }).join('');

    let winnerRibbonHTML = '';
    if (isTrickResolving && winnerSeat !== undefined && this.announcementMode === 'detailed') {
      const winnerP = state.players[winnerSeat];
      const winnerIsUs = winnerSeat === bottomSeat || winnerSeat === topSeat;
      const trickPts = trick.points ?? trick.cards.reduce((s, c) => s + c.card.pointValue, 0);
      const ptsTxt = trickPts === 1 ? '1 pt' : `${trickPts} pts`;
      winnerRibbonHTML = `
        <div class="trick-winner-ribbon ${winnerIsUs ? 'team-us' : 'team-them'}" role="status">
          <span>🏆</span>
          <span>${escapeHtml(winnerP?.name || 'Player')} won Trick #${trick.trickNumber} (+${ptsTxt}) • ${winnerIsUs ? 'Team Us' : 'Team Them'}</span>
        </div>
      `;
    }

    return cardsHTML + winnerRibbonHTML;
  }

  /**
   * Multiplayer Lobby Widget: Displayed in table center when waiting for host to start match
   */
  private renderLobbyWidget(state: GameState, mySeat: PlayerSeat): string {
    const hostSeat = state.hostSeat ?? 0;
    const isSolo = !state.roomId || state.roomId === 'SOLO_ROOM' || state.roomId.startsWith('solo') || state.settings?.mode === 'SINGLE_PLAYER';
    const isHost = isSolo || mySeat === hostSeat;
    const hostPlayer = state.players[hostSeat];
    const hostName = hostPlayer ? hostPlayer.name : 'Host';

    const connectedCount = state.players.filter(p => !p.isBot && p.isConnected).length;
    const graceCount = state.players.filter(p => !p.isBot && !p.isConnected && p.isDisconnectedGrace).length;
    const occupiedCount = connectedCount + graceCount;
    const statusPriority: Record<string, number> = { pending: 0, room_full: 1, accepted: 2, declined: 3 };
    const joinRequests = [...(state.pendingJoinRequests || [])].sort(
      (a, b) => (statusPriority[a.status] ?? 4) - (statusPriority[b.status] ?? 4) || a.requestedAt - b.requestedAt
    );
    const pendingCount = joinRequests.filter(r => r.status === 'pending').length;

    const statusBadgeMap: Record<string, { label: string; cls: string }> = {
      pending: { label: '⏳ Pending', cls: 'status-pending' },
      accepted: { label: '✅ Accepted', cls: 'status-accepted' },
      declined: { label: '❌ Declined', cls: 'status-declined' },
      room_full: { label: '🚫 Room Full', cls: 'status-room-full' }
    };

    const hasRequestsPanel = isHost && joinRequests.length > 0;

    return `
      <div class="multiplayer-lobby-card" id="multiplayer-lobby-card">
        <div class="lobby-header">
          <span class="lobby-badge">👥 MULTIPLAYER ROOM LOBBY • ${connectedCount}/4 SEATS${graceCount > 0 ? ` (${graceCount} RECONNECTING)` : ''}</span>
          <h2 class="lobby-room-code">Room: <span>${state.roomId}</span></h2>
          <p class="lobby-tagline">Invite friends to play 28 Cards together!</p>
        </div>

        ${this.lobbyAlertMessage ? `
          <div class="lobby-capacity-alert" id="lobby-capacity-alert" role="alert">
            <span>⚠️</span>
            <span>${escapeHtml(this.lobbyAlertMessage)}</span>
          </div>
        ` : ''}

        ${hasRequestsPanel ? `
          <div class="lobby-join-requests-card ${pendingCount > 0 ? 'has-pending' : ''}" id="lobby-join-requests-panel" role="region" aria-live="polite" aria-label="Player Join Requests">
            <div class="join-requests-banner ${pendingCount > 0 ? 'is-active' : ''}">
              <span class="join-requests-banner-title">
                ${pendingCount > 0 ? '<span class="live-pulse-dot dark" aria-hidden="true"></span>' : ''}
                <span>📩 JOIN REQUESTS${pendingCount > 0 ? ` (${pendingCount})` : ''}</span>
              </span>
              <span class="lobby-requests-cap ${occupiedCount >= 4 ? 'is-full' : ''}">${occupiedCount >= 4 ? 'Full 4/4' : `${4 - occupiedCount} Open`}</span>
            </div>

            <div class="lobby-requests-list">
              ${joinRequests.map(req => {
                const badge = statusBadgeMap[req.status] || statusBadgeMap.pending;
                return `
                  <div class="lobby-request-item ${badge.cls}" data-request-id="${escapeHtml(req.requestId)}" data-request-status="${escapeHtml(req.status)}">
                    <div class="lobby-req-left">
                      <span class="lobby-req-avatar">${escapeHtml(req.avatar || '🤠')}</span>
                      <div class="lobby-req-meta">
                        <span class="lobby-req-name">${escapeHtml(req.playerName)}</span>
                        <span class="lobby-req-status-pill ${badge.cls}">${badge.label}</span>
                      </div>
                    </div>
                    ${req.status === 'pending' ? `
                      <div class="lobby-req-actions">
                        <button type="button" class="btn-req-accept" data-approve-req="${escapeHtml(req.requestId)}">✓ Accept</button>
                        <button type="button" class="btn-req-decline" data-decline-req="${escapeHtml(req.requestId)}">✕ Decline</button>
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        <!-- 4 Seats Roster -->
        <div class="lobby-seats-roster" id="lobby-seats-roster">
          ${[0, 2, 1, 3].map(seatIdx => {
            const p = state.players[seatIdx];
            const isMe = seatIdx === mySeat;
            const isSeatHost = seatIdx === hostSeat;
            const isOccupied = !p.isBot && p.isConnected;
            const isGrace = !p.isBot && !p.isConnected && Boolean(p.isDisconnectedGrace);
            const seatPosLabel = seatIdx === 0
              ? 'South'
              : (seatIdx === 2 ? 'North' : (seatIdx === 1 ? 'East' : 'West'));
            const roleLabel = isSeatHost
              ? `👑 Host (${seatPosLabel})`
              : (seatIdx === 2 || seatIdx === 0 ? `🛡️ Partner (${seatPosLabel})` : `⚔️ Opponent (${seatPosLabel})`);
            const teamClass = (seatIdx === 0 || seatIdx === 2) ? 'team-us' : 'team-them';

            return `
              <div class="lobby-roster-item ${teamClass} ${isOccupied ? 'is-ready' : (isGrace ? 'is-grace' : 'is-waiting')} ${isMe ? 'is-me' : ''}" data-roster-seat="${seatIdx}" data-seat-presence="${isOccupied ? 'connected' : (isGrace ? 'reconnecting' : 'open')}">
                <div class="lobby-roster-avatar">${(isOccupied || isGrace) ? p.avatar : '👤'}</div>
                <div class="lobby-roster-info">
                  <div class="lobby-roster-name">${(isOccupied || isGrace) ? escapeHtml(p.name) : 'Waiting for player...'} ${isMe ? '(You)' : ''}</div>
                  <div class="lobby-roster-role">${roleLabel}</div>
                </div>
                <div class="lobby-roster-status ${isOccupied ? 'ready' : (isGrace ? 'reconnecting' : 'waiting')}">
                  ${isOccupied ? '✓ Ready' : (isGrace ? '⏳ Reconnecting...' : 'Bot fallback')}
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <!-- WhatsApp & Share Link in Multiplayer Lobby Room -->
        <div class="start-share-row lobby-share-row" id="lobby-share-row" style="margin: 10px 0 12px 0;">
          <a class="btn-share-option btn-share-whatsapp" id="btn-lobby-share-wa" href="https://api.whatsapp.com/send?text=${encodeURIComponent('Join me for a game of 28 Cards-Gnanamai! Table Room: ' + state.roomId + '\nPlay here: ' + (getPublicOrigin()) + '/?room=' + state.roomId)}" target="_blank" rel="noopener noreferrer" title="Share room invite on WhatsApp">
            <span class="share-icon">💬</span>
            <span>WhatsApp</span>
          </a>
          <button type="button" class="btn-share-option btn-share-link" id="btn-lobby-share-link" title="Copy or share table invite link">
            <span class="share-icon">🔗</span>
            <span class="share-link-text">Share Link</span>
          </button>
        </div>

        <!-- Host vs Guest Controls -->
        <div class="lobby-controls-zone">
          ${isHost ? `
            <button type="button" class="btn-start-game-main btn-lobby-start-action" id="btn-lobby-start-action">
              <span>🎮 Start Game</span>
            </button>
            <p class="lobby-host-hint">You shared the link! You can start the game now with bots filling any open seats, or wait for friends.</p>
          ` : `
            <div class="lobby-guest-waiting-box">
              <span class="live-pulse-dot gold"></span>
              <span>Waiting for host (<strong>${hostName}</strong>) to start the game...</span>
            </div>
            <p class="lobby-guest-hint">The game will start automatically as soon as the host clicks Start Game.</p>
          `}
        </div>
      </div>
    `;
  }

  /**
   * Concise Bidding Card: Centered on table felt with 5s bot turns and 30s human turns
   */
  private renderBiddingWidget(state: GameState, mySeat: PlayerSeat): string {
    const isBiddingStarted = state.biddingStarted !== false || state.bidsHistory.length > 0;
    if (!isBiddingStarted) {
      const hostSeat = state.hostSeat ?? 0;
      const isSolo = !state.roomId || state.roomId === 'SOLO_ROOM' || state.roomId.startsWith('solo') || state.settings?.mode === 'SINGLE_PLAYER';
      const isHost = isSolo || mySeat === hostSeat;
      const hostPlayer = state.players[hostSeat];
      const hostName = hostPlayer ? hostPlayer.name : 'Host';

      return `
        <div class="bidding-side-card bidding-center-card clean-thinking-centerpiece start-bidding-centerpiece team-us">
          <div class="bidding-side-header">
            <span class="bidding-phase-badge">🃏 4 CARDS DEALT</span>
            <span class="bidding-side-timer-pill">Round ${state.roundNumber}</span>
          </div>

          <div class="start-bidding-content">
            <div class="start-bidding-hero">
              <span class="start-bidding-icon">🎴</span>
              <div class="start-bidding-info">
                <strong class="start-bidding-title">Cards Dealt!</strong>
                <p class="start-bidding-desc">${isHost ? 'Review your 4 cards below and tap to start bidding.' : 'Review your 4 cards below. Waiting for host to start bidding.'}</p>
              </div>
            </div>

            <div class="start-bidding-action-row">
              ${isHost ? `
                <button type="button" class="btn-start-game-main btn-commence-bidding" id="btn-commence-bidding">
                  <span>🎮 Start Bidding</span>
                </button>
                <p class="start-bidding-host-hint">You are the host. Tap Start Bidding when you are ready to place bids.</p>
              ` : `
                <div class="lobby-guest-waiting-box start-bidding-guest-waiting">
                  <span class="live-pulse-dot gold"></span>
                  <span>Waiting for host (<strong>${hostName}</strong>) to start bidding...</span>
                </div>
                <p class="start-bidding-guest-hint">The bidding will begin automatically when ${hostName} taps Start Bidding.</p>
              `}
            </div>
          </div>
        </div>
      `;
    }

    const currentBidder = state.players[state.biddingTurnSeat];
    const highestBidder = state.highestBidderSeat !== undefined ? state.players[state.highestBidderSeat] : null;
    const isHumanTurn = currentBidder && !currentBidder.isBot;
    const isMyTurn = state.biddingTurnSeat === mySeat;

    let latestActionHTML = '';
    if (state.bidsHistory.length > 0) {
      const lastBid = state.bidsHistory[state.bidsHistory.length - 1];
      const lastPlayer = state.players[lastBid.playerIndex];
      const isLastUs = lastPlayer.seat === 0 || lastPlayer.seat === 2;
      const lastTeamClass = isLastUs ? 'team-us' : 'team-them';
      const displayName = lastPlayer.seat === 2 ? 'Partner' : (lastPlayer.seat === 0 ? 'You' : lastPlayer.name);
      if (lastBid.isPass) {
        latestActionHTML = `
          <span class="latest-action-text">${lastPlayer.avatar} <strong>${displayName}</strong> passed</span>
        `;
      } else {
        latestActionHTML = `
          <span class="latest-action-text">${lastPlayer.avatar} <strong>${displayName}</strong> bid <strong>${lastBid.amount} pts</strong></span>
        `;
      }
    } else {
      latestActionHTML = `
        <span class="latest-action-text">🎯 Bidding opened (Min ${MIN_BID} pts)</span>
      `;
    }

    const isLeaderUs = highestBidder && (highestBidder.seat === 0 || highestBidder.seat === 2);
    const leaderTeamClass = highestBidder ? (isLeaderUs ? 'team-us' : 'team-them') : '';
    const leaderDisplayName = highestBidder ? (highestBidder.seat === 2 ? 'Partner' : (highestBidder.seat === 0 ? 'You' : highestBidder.name)) : '';
    const currentBidderDisplayName = currentBidder.seat === 2 ? 'Partner' : (currentBidder.seat === 0 ? 'You' : currentBidder.name);
    const turnOwnerName = currentBidder.seat === mySeat ? 'Your' : (currentBidder.seat === 2 ? 'Partner\'s' : `${currentBidder.name}'s`);
    const isPartnerTurn = currentBidder.seat === 2;
    const isUsTurn = isMyTurn || isPartnerTurn;
    const turnStateClass = isMyTurn ? 'is-my-turn' : (isPartnerTurn ? 'is-partner-thinking' : 'is-bot-thinking');
    const partnerColorClass = isUsTurn ? 'gold' : 'red';

    const bottomSeat = mySeat;
    const rightSeat = ((mySeat + 1) % 4) as PlayerSeat;
    const topSeat = ((mySeat + 2) % 4) as PlayerSeat;
    const leftSeat = ((mySeat + 3) % 4) as PlayerSeat;

    let directionArrow = '⬇️';
    let directionClass = 'down';
    let directionText = 'YOUR TURN';
    if (state.biddingTurnSeat === topSeat) {
      directionArrow = '⬆️';
      directionClass = 'up';
      directionText = 'Partner Bidding';
    } else if (state.biddingTurnSeat === rightSeat) {
      directionArrow = '➡️';
      directionClass = 'right';
      directionText = 'East Bidding';
    } else if (state.biddingTurnSeat === leftSeat) {
      directionArrow = '⬅️';
      directionClass = 'left';
      directionText = 'West Bidding';
    }

    const nextBidTarget = state.currentHighestBid > 0 ? (state.currentHighestBid + 1) : MIN_BID;
    const biddingForText = state.currentHighestBid > 0 ? `${nextBidTarget} pts` : `${MIN_BID} pts (Opening)`;
    const heldByText = highestBidder 
      ? `Held by ${leaderDisplayName}: ${state.currentHighestBid} pts` 
      : `Min ${MIN_BID} pts`;

    return `
      <div class="bidding-side-card bidding-center-card clean-thinking-centerpiece ${isUsTurn ? 'team-us' : 'team-them'}">
        <div class="bidding-side-header">
          <span class="bidding-phase-badge">🃏 BIDDING PHASE</span>
          ${isHumanTurn ? `
            <span class="bidding-side-timer-pill untimed-human" id="bidding-header-timer-pill" style="display: none !important;">30s turn</span>
          ` : `
            <span class="bidding-side-timer-pill" id="bidding-header-timer-pill">${this.botBiddingSeconds}s turn</span>
          `}
        </div>

        <!-- Prominent, Big & Bold Turn Announcement Banner (Strictly Inside Card; shown in Detailed Mode) -->
        ${this.announcementMode === 'detailed' ? `<div class="bidding-turn-announcement-banner in-screen-turn-highlight ${isUsTurn ? 'team-us' : 'team-them'}" id="bidding-turn-announcement">👉 ${turnOwnerName} Turn</div>` : ''}

        <!-- ONLY WHO IS BIDDING & WHOSE TURN -->
        <div class="status-summary-item turn highlighted-thinking ${turnStateClass} ${isUsTurn ? 'team-us' : 'team-them'}" title="Thinking">
          <div class="turn-thinking-val">
            <span class="thinking-person-avatar ${partnerColorClass}">${currentBidder.avatar}</span>
            <div class="thinking-person-details">
              <span class="thinking-person-name ${partnerColorClass}">${currentBidderDisplayName}</span>
              <div class="thinking-status-sub ${isMyTurn ? 'user-turn-badge' : (isUsTurn ? 'partner' : 'them')}">
                ${!isHumanTurn ? `
                  <span class="thinking-status-timer">(<span id="bot-thinking-sec">${this.botBiddingSeconds}</span>s)</span>
                  <span class="thinking-dots mini">
                    <span class="dot dot-1 ${partnerColorClass}"></span>
                    <span class="dot dot-2 ${partnerColorClass}"></span>
                    <span class="dot dot-3 ${partnerColorClass}"></span>
                  </span>
                ` : `
                  <span class="thinking-status-timer" id="bidding-countdown-sec" style="display: none !important;">30s</span>
                `}
              </div>
            </div>
          </div>
        </div>

        <!-- WHAT IT IS BIDDING FOR -->
        <div class="bidding-target-row">
          <span class="target-icon">🎯</span>
          <span class="target-label">Bidding for:</span>
          <strong class="target-pts">${biddingForText}</strong>
          <span class="target-current-held">(${heldByText})</span>
        </div>

        <!-- Actions / Timers in Bidding Center Card -->
        ${isMyTurn ? `
          <div class="bidding-actions-row">
            <button class="btn-bidding-next highlighted" id="btn-bidding-next-action" type="button" aria-label="Next">
              <span class="btn-next-label">Next</span>
              <span class="btn-next-timer" style="display: none !important;">(<span id="bidding-countdown-num">30</span>s)</span>
            </button>
            <div class="bidding-timer-bar-track untimed-human" aria-hidden="true" title="Time to bid" style="display: none !important;">
              <div class="bidding-timer-bar-fill" id="bidding-timer-bar-fill" style="width: 100%;"></div>
            </div>
          </div>
        ` : (isHumanTurn ? `
          <div class="bidding-actions-row human-thinking-actions-row" style="display: none !important;">
            <div class="bidding-timer-bar-track" aria-hidden="true" title="Human thinking countdown">
              <div class="bidding-timer-bar-fill human-thinking-bar" id="bidding-timer-bar-fill" style="width: 100%;"></div>
            </div>
          </div>
        ` : `
          <div class="bidding-actions-row bot-thinking-actions-row">
            <div class="bidding-timer-bar-track" aria-hidden="true" title="Bot thinking countdown">
              <div class="bidding-timer-bar-fill bot-thinking-bar" id="bot-bidding-timer-bar-fill" style="width: ${(this.botBiddingSeconds / 5) * 100}%;"></div>
            </div>
          </div>
        `)}

        <!-- Link to view Bidding Recap in another page -->
        <div class="bidding-recap-pill-row">
          <button class="btn-bidding-recap-link" id="btn-bidding-view-recap" type="button" title="View Round Bidding Recap in another page">
            <span>📜 View Bidding Recap</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderBiddingSideWidget(state: GameState, mySeat: PlayerSeat): string {
    return this.renderBiddingWidget(state, mySeat);
  }

  private attachEventListeners(): void {
    const executeCardPlay = (cardId: string, cardEl?: HTMLElement | null) => {
      // Cancel any pending final-turn auto-discard timer to prevent duplicate discards
      if (this.autoFinalDiscardTimer) {
        clearTimeout(this.autoFinalDiscardTimer);
        this.autoFinalDiscardTimer = null;
      }
      // Prevent duplicate animations or repeated rapid-fire clicks
      if (this.isDiscardingInProgress) return;
      this.isDiscardingInProgress = true;

      // Safety timeout to prevent locking if network response is delayed
      if (this.discardTimeout) clearTimeout(this.discardTimeout);
      this.discardTimeout = setTimeout(() => {
        this.isDiscardingInProgress = false;
      }, 500);

      // Smooth discard animation from player's hand
      if (cardEl) {
        cardEl.classList.add('is-discarding');
      }

      this.callbacks.onCardClick(cardId);
      this.selectedCardId = null;
    };

    // Final-turn automatic discard: when it's the player's final turn (1 remaining card, 1 legal move)
    // automatically lift and discard the last card with a smooth visible animation (no click required).
    if (
      this.lastState &&
      this.lastState.phase === 'PLAYING' &&
      this.lastState.currentTurnSeat === this.lastSeat &&
      !this.isDiscardingInProgress
    ) {
      const mePlayer = this.lastState.players[this.lastSeat];
      const alreadyPlayedInTrick = Boolean(this.lastState.currentTrick?.cards.some(c => c.seat === this.lastSeat));
      if (mePlayer && !mePlayer.isBot && !alreadyPlayedInTrick && mePlayer.hand.length === 1) {
        const onlyCard = mePlayer.hand[0];
        const finalKey = `${this.lastState.roomId || 'SOLO'}_R${this.lastState.roundNumber}_T${this.lastState.currentTrick?.trickNumber || 8}_S${this.lastSeat}_${onlyCard.id}`;
        if (this.lastAutoPlayedFinalCardKey !== finalKey) {
          this.lastAutoPlayedFinalCardKey = finalKey;
          if (this.autoFinalDiscardTimer) clearTimeout(this.autoFinalDiscardTimer);
          const expectedRound = this.lastState.roundNumber;
          const expectedTrick = this.lastState.currentTrick?.trickNumber || 8;
          this.autoFinalDiscardTimer = setTimeout(() => {
            this.autoFinalDiscardTimer = null;
            const live = this.lastState;
            if (
              !live ||
              live.phase !== 'PLAYING' ||
              live.roundNumber !== expectedRound ||
              (live.currentTrick?.trickNumber || 8) !== expectedTrick ||
              live.currentTurnSeat !== this.lastSeat ||
              this.isDiscardingInProgress
            ) {
              return;
            }
            const livePlayer = live.players[this.lastSeat];
            if (!livePlayer || livePlayer.hand.length !== 1 || livePlayer.hand[0].id !== onlyCard.id) {
              return;
            }
            const cardEl = this.mountEl.querySelector(`#player-hand-container .game-card[data-card-id="${onlyCard.id}"]`) as HTMLElement | null;
            executeCardPlay(onlyCard.id, cardEl);
          }, 450);
        }
      }
    }

    const handContainer = this.mountEl.querySelector('#player-hand-container');
    if (handContainer) {
      // 1. Playable cards: Instant discard on single tap / click / swipe-up
      handContainer.querySelectorAll('.game-card.is-playable').forEach(cardEl => {
        const cardId = (cardEl as HTMLElement).getAttribute('data-card-id');
        if (!cardId) return;

        let touchStartX = 0;
        let touchStartY = 0;
        let touchDeltaX = 0;
        let touchDeltaY = 0;
        let touchStartTime = 0;
        let isTouching = false;
        let isGesturePlay = false;

        cardEl.addEventListener('touchstart', (e: any) => {
          if (e.touches && e.touches.length > 0) {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchDeltaX = 0;
            touchDeltaY = 0;
            touchStartTime = Date.now();
            isTouching = true;
            isGesturePlay = false;
          }
        }, { passive: true });

        cardEl.addEventListener('touchmove', (e: any) => {
          if (!isTouching || !e.touches || e.touches.length === 0) return;
          const currentX = e.touches[0].clientX;
          const currentY = e.touches[0].clientY;
          touchDeltaX = currentX - touchStartX;
          touchDeltaY = currentY - touchStartY;
          if (touchDeltaY < -8) {
            // Visual drag feedback upwards
            const translateY = Math.max(-90, touchDeltaY - 15);
            (cardEl as HTMLElement).style.transform = `translateY(${translateY}px) scale(1.08)`;
          }
        }, { passive: true });

        cardEl.addEventListener('touchend', (e: any) => {
          if (!isTouching) return;
          isTouching = false;
          (cardEl as HTMLElement).style.transform = '';

          const elapsed = Date.now() - touchStartTime;
          const distX = Math.abs(touchDeltaX);
          const distY = Math.abs(touchDeltaY);

          // 1. Dragged/swiped upward by > 25px: Play immediately!
          if (touchDeltaY < -25) {
            isGesturePlay = true;
            if (e.cancelable) e.preventDefault();
            executeCardPlay(cardId, cardEl as HTMLElement);
            return;
          }

          // 2. Direct clean tap on mobile (movement < 20px, duration < 500ms): Play immediately!
          if (distX < 20 && distY < 20 && elapsed < 500) {
            isGesturePlay = true;
            if (e.cancelable) e.preventDefault();
            executeCardPlay(cardId, cardEl as HTMLElement);
            return;
          }
        });

        // Click / Mouse handler (Desktop or browsers without touch events)
        cardEl.addEventListener('click', (e) => {
          e.stopPropagation();
          // If already played via touchend, avoid duplicate firing
          if (isGesturePlay) {
            isGesturePlay = false;
            return;
          }
          executeCardPlay(cardId, cardEl as HTMLElement);
        });
      });

      // 2. Unplayable cards: Gentle shake feedback when tapped
      handContainer.querySelectorAll('.game-card:not(.is-playable)').forEach(cardEl => {
        const handleUnplayable = (e: Event) => {
          e.stopPropagation();
          (cardEl as HTMLElement).classList.add('card-shake');
          setTimeout(() => {
            (cardEl as HTMLElement).classList.remove('card-shake');
          }, 380);
        };
        cardEl.addEventListener('click', handleUnplayable);
        cardEl.addEventListener('touchend', handleUnplayable);
      });
    }

    // Play Selected Button click / touchend (if present)
    const playSelectedBtn = this.mountEl.querySelector('#btn-play-selected-action');
    if (playSelectedBtn) {
      const handlePlayBtn = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.selectedCardId) {
          const selectedCardEl = this.mountEl.querySelector(`[data-card-id="${this.selectedCardId}"]`) as HTMLElement;
          executeCardPlay(this.selectedCardId, selectedCardEl);
        }
      };
      playSelectedBtn.addEventListener('click', handlePlayBtn);
      playSelectedBtn.addEventListener('touchend', handlePlayBtn);
    }

    // Deselect if clicking on felt table background
    const feltTable = this.mountEl.querySelector('#game-felt-table');
    if (feltTable) {
      feltTable.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (!target.closest('.game-card') && !target.closest('.south-actions-bar')) {
          if (this.selectedCardId) {
            this.selectedCardId = null;
            if (this.lastState) {
              this.render(this.lastState, this.lastSeat);
            }
          }
        }
      });
    }

    // Reveal Trump button click & touch
    const revealBtn = this.mountEl.querySelector('#btn-reveal-trump-action');
    if (revealBtn) {
      const handleReveal = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.canRevealTrump) {
          this.callbacks.onAskTrumpClick();
        } else {
          this.callbacks.onShowTrumpHelp?.();
        }
      };
      revealBtn.addEventListener('click', handleReveal);
      revealBtn.addEventListener('touchend', handleReveal);
    }

    // Trump Card in top HUD click & touch (interactive tap-to-reveal or peek/status)
    const trumpMount = this.mountEl.querySelector('#hud-trump-mount');
    if (trumpMount) {
      const handleTrumpMount = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.canRevealTrump) {
          this.callbacks.onAskTrumpClick();
        } else {
          this.callbacks.onShowTrumpHelp?.();
        }
      };
      trumpMount.addEventListener('click', handleTrumpMount);
      trumpMount.addEventListener('touchend', handleTrumpMount);
    }

    // Next round click (from actions bar or victory center card)
    const nextRoundBtns = this.mountEl.querySelectorAll('#btn-next-round-action, #btn-center-next-round');
    nextRoundBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        this.callbacks.onNextRoundClick();
      });
    });

    // Restart match click (from actions bar or victory center card)
    const restartBtns = this.mountEl.querySelectorAll('#btn-restart-match-action, #btn-center-restart-match');
    restartBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        this.callbacks.onRestartMatchClick();
      });
    });

    // Advance tournament stage click
    const nextTournamentBtn = this.mountEl.querySelector('#btn-center-next-tournament');
    if (nextTournamentBtn) {
      nextTournamentBtn.addEventListener('click', () => {
        this.callbacks.onNextTournamentStage?.();
      });
    }

    // Request playing hint click
    const hintBtn = this.mountEl.querySelector('#btn-request-hint');
    if (hintBtn) {
      hintBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onRequestHint?.();
      });
    }

    // Quick emoji reaction clicks
    this.mountEl.querySelectorAll('.btn-emoji-react').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const emoji = btn.getAttribute('data-emoji');
        if (emoji) {
          this.callbacks.onSendEmoji?.(emoji);
        }
      });
    });

    // Exit table button click
    const exitTableBtn = this.mountEl.querySelector('#btn-table-exit-action');
    if (exitTableBtn) {
      exitTableBtn.addEventListener('click', () => {
        this.callbacks.onExitClick?.();
      });
    }

    // In-HUD Share Table Room code & link
    const hudShareBtn = this.mountEl.querySelector('#btn-hud-share-room');
    if (hudShareBtn && this.lastState?.roomId) {
      hudShareBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const code = this.lastState?.roomId;
        if (!code) return;
        const origin = getPublicOrigin();
        const shareUrl = `${origin}/?room=${code}`;

        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(shareUrl);
          }
        } catch {
          try {
            const tempInput = document.createElement('textarea');
            tempInput.value = shareUrl;
            tempInput.style.position = 'fixed';
            tempInput.style.opacity = '0';
            document.body.appendChild(tempInput);
            tempInput.focus();
            tempInput.select();
            document.execCommand('copy');
            document.body.removeChild(tempInput);
          } catch {
            // ignore
          }
        }

        const pillEl = hudShareBtn.querySelector('.room-pill-code');
        if (pillEl) {
          const orig = pillEl.textContent;
          pillEl.textContent = '✓ Copied!';
          setTimeout(() => {
            pillEl.textContent = orig;
          }, 2000);
        }

        if (typeof navigator !== 'undefined' && navigator.share) {
          try {
            const shareData: ShareData = {
              title: '28 Card Game - Gnanamai',
              url: shareUrl
            };
            if (!navigator.canShare || navigator.canShare(shareData)) {
              await navigator.share(shareData);
            }
          } catch {
            // ignore
          }
        }
      });
    }

    // Center Trump Selection click (if human player is choosing trump)
    const btnCenterTrump = this.mountEl.querySelector('#btn-center-trump-action.is-my-trump-turn');
    if (btnCenterTrump) {
      const handleCenterTrump = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.triggerProceedTrump();
      };
      btnCenterTrump.addEventListener('click', handleCenterTrump);
      btnCenterTrump.addEventListener('touchend', handleCenterTrump);
    }

    // Bidding Recap in another page triggers (HUD Bid card, HUD Recap button, center cards)
    const recapTriggerSelector = '#btn-hud-bid-card, #btn-hud-bidding-recap, #btn-center-view-recap, #btn-bidding-view-recap';
    this.mountEl.querySelectorAll(recapTriggerSelector).forEach(btn => {
      const handleRecapClick = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onShowBiddingRecap?.();
      };
      btn.addEventListener('click', handleRecapClick);
      btn.addEventListener('touchend', handleRecapClick);
    });

    // Previous Trick History triggers (HUD button and Action bar button)
    const prevTrickSelector = '#btn-hud-prev-trick, #btn-action-prev-trick';
    this.mountEl.querySelectorAll(prevTrickSelector).forEach(btn => {
      const handlePrevTrick = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onShowPreviousTrick?.();
      };
      btn.addEventListener('click', handlePrevTrick);
      btn.addEventListener('touchend', handlePrevTrick);
    });

    // Start Bidding button click
    const btnCommence = this.mountEl.querySelector('#btn-commence-bidding');
    if (btnCommence) {
      const handleCommence = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onStartBiddingClick?.();
      };
      btnCommence.addEventListener('click', handleCommence);
      btnCommence.addEventListener('touchend', handleCommence);
    }

    // Bidding Phase Next Bidder / Okay button click
    const btnNextBid = this.mountEl.querySelector('#btn-bidding-next-action');
    if (btnNextBid) {
      const handleNextClick = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.triggerProceedBid();
      };
      btnNextBid.addEventListener('click', handleNextClick);
      btnNextBid.addEventListener('touchend', handleNextClick);
    }

    // Multiplayer Lobby: Host Start Match Button
    const btnLobbyStart = this.mountEl.querySelector('#btn-lobby-start-action');
    if (btnLobbyStart) {
      const handleLobbyStart = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onStartMatchClick?.();
      };
      btnLobbyStart.addEventListener('click', handleLobbyStart);
      btnLobbyStart.addEventListener('touchend', handleLobbyStart);
    }

    // Multiplayer Lobby: Host Accept / Decline Join Requests
    this.mountEl.querySelectorAll('[data-approve-req]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const reqId = (btn as HTMLElement).getAttribute('data-approve-req');
        if (reqId) this.callbacks.onApproveJoinRequest?.(reqId);
      });
    });
    this.mountEl.querySelectorAll('[data-decline-req]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const reqId = (btn as HTMLElement).getAttribute('data-decline-req');
        if (reqId) this.callbacks.onDeclineJoinRequest?.(reqId);
      });
    });

    // Multiplayer Lobby: WhatsApp Share
    const btnLobbyWa = this.mountEl.querySelector('#btn-lobby-share-wa') as HTMLAnchorElement | null;
    if (btnLobbyWa) {
      btnLobbyWa.addEventListener('click', (e) => {
        const code = this.lastState?.roomId;
        if (!code) return;
        const origin = getPublicOrigin();
        const shareUrl = `${origin}/?room=${code}`;
        const msg = `Join me for a game of 28 Cards-Gnanamai! Table Room: ${code}\nPlay here: ${shareUrl}`;
        const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
        const waUrl = isMobile
          ? `whatsapp://send?text=${encodeURIComponent(msg)}`
          : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
        btnLobbyWa.href = isMobile ? waUrl : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
        if (isMobile) {
          e.preventDefault();
          window.location.href = waUrl;
        }
      });
    }

    // Multiplayer Lobby: Copy / Share Link
    const btnLobbyLink = this.mountEl.querySelector('#btn-lobby-share-link');
    if (btnLobbyLink) {
      btnLobbyLink.addEventListener('click', async (e) => {
        e.preventDefault();
        const code = this.lastState?.roomId;
        if (!code) return;
        const origin = getPublicOrigin();
        const shareUrl = `${origin}/?room=${code}`;
        try {
          if (navigator.clipboard) {
            await navigator.clipboard.writeText(shareUrl);
          } else {
            const temp = document.createElement('input');
            temp.value = shareUrl;
            document.body.appendChild(temp);
            temp.select();
            document.execCommand('copy');
            document.body.removeChild(temp);
          }
          const textEl = btnLobbyLink.querySelector('.share-link-text');
          if (textEl) {
            const original = textEl.textContent;
            textEl.textContent = '✓ Copied!';
            setTimeout(() => { if (textEl) textEl.textContent = original; }, 2000);
          }
        } catch {
          // ignore
        }
        if (typeof navigator !== 'undefined' && navigator.share) {
          try {
            await navigator.share({ title: '28 Cards-Gnanamai', url: shareUrl });
          } catch {
            // ignore
          }
        }
      });
    }
  }

  private startBiddingCountdown(): void {
    this.clearBiddingCountdown();
    this.biddingCountdownSeconds = 30;
    this.biddingCountdownTimer = setInterval(() => {
      this.biddingCountdownSeconds--;
      const numEl = document.getElementById('bidding-countdown-num');
      if (numEl) numEl.textContent = Math.max(0, this.biddingCountdownSeconds).toString();

      const secEl = document.getElementById('bidding-countdown-sec');
      if (secEl) secEl.textContent = Math.max(0, this.biddingCountdownSeconds).toString();

      const headerPill = document.getElementById('bidding-header-timer-pill');
      if (headerPill) headerPill.textContent = `${Math.max(1, this.biddingCountdownSeconds)}s turn`;

      const barFillEl = document.getElementById('bidding-timer-bar-fill');
      if (barFillEl) {
        const pct = Math.max(0, (this.biddingCountdownSeconds / 30) * 100);
        barFillEl.style.width = `${pct}%`;
      }

      const humanSecEls = document.querySelectorAll('.seat-human-sec');
      humanSecEls.forEach(el => {
        el.textContent = Math.max(1, this.biddingCountdownSeconds).toString();
      });

      if (this.biddingCountdownSeconds <= 0) {
        this.triggerProceedBid();
      }
    }, 1000);
  }

  private clearBiddingCountdown(): void {
    this.clearTurnDelayTimer();
    if (this.biddingCountdownTimer) {
      clearInterval(this.biddingCountdownTimer);
      this.biddingCountdownTimer = null;
    }
    this.biddingCountdownSeconds = 30;
  }

  private triggerProceedBid(): void {
    this.clearBiddingCountdown();
    this.callbacks.onNextBidClick?.();
  }

  private startBotBiddingCountdown(seat: PlayerSeat): void {
    this.clearBotBiddingCountdown();
    this.lastBotBiddingSeat = seat;
    this.botBiddingSeconds = 5;
    this.botBiddingTimer = setInterval(() => {
      this.botBiddingSeconds--;
      if (typeof document === 'undefined') return;
      const botPillEl = document.getElementById('bidding-header-timer-pill');
      if (botPillEl) botPillEl.textContent = `${Math.max(1, this.botBiddingSeconds)}s turn`;

      const botSecEl = document.getElementById('bot-thinking-sec');
      if (botSecEl) botSecEl.textContent = Math.max(1, this.botBiddingSeconds).toString();

      const botHintEl = document.getElementById('bot-bidding-hint-sec');
      if (botHintEl) botHintEl.textContent = Math.max(1, this.botBiddingSeconds).toString();

      const botBarEl = document.getElementById('bot-bidding-timer-bar-fill');
      if (botBarEl) {
        const pct = Math.max(0, (this.botBiddingSeconds / 5) * 100);
        botBarEl.style.width = `${pct}%`;
      }

      const seatSecEls = document.querySelectorAll('.seat-bot-sec');
      seatSecEls.forEach(el => {
        el.textContent = Math.max(1, this.botBiddingSeconds).toString();
      });

      if (this.botBiddingSeconds <= 0) {
        this.clearBotBiddingCountdown();
      }
    }, 1000);
  }

  private clearBotBiddingCountdown(): void {
    this.clearTurnDelayTimer();
    if (this.botBiddingTimer) {
      clearInterval(this.botBiddingTimer);
      this.botBiddingTimer = null;
    }
    this.lastBotBiddingSeat = null;
    this.botBiddingSeconds = 5;
  }

  private clearTurnDelayTimer(): void {
    if (this.turnStartDelayTimer) {
      clearTimeout(this.turnStartDelayTimer);
      this.turnStartDelayTimer = null;
    }
  }

  private clearTrumpCountdown(): void {
    if (this.trumpCountdownTimer) {
      clearInterval(this.trumpCountdownTimer);
      this.trumpCountdownTimer = null;
    }
    this.hasTrumpReviewTriggered = false;
    this.trumpCountdownSeconds = 5;
  }

  private triggerProceedTrump(): void {
    if (this.trumpCountdownTimer) {
      clearInterval(this.trumpCountdownTimer);
      this.trumpCountdownTimer = null;
    }
    this.hasTrumpReviewTriggered = true;
    this.callbacks.onProceedTrumpClick?.();
  }

  private getSeatTurnBadge(seat: PlayerSeat, state: GameState): string {
    const mySeat = this.lastSeat ?? 0;
    const partnerSeat = ((mySeat + 2) % 4) as PlayerSeat;

    // 1. BIDDING PHASE
    if (state.phase === 'BIDDING') {
      const isBiddingActive = state.biddingStarted !== false || state.bidsHistory.length > 0;
      if (!isBiddingActive) {
        return ''; // After bidding starts only, show player is thinking!
      }

      const isTurn = state.biddingTurnSeat === seat;
      const isHighest = state.highestBidderSeat === seat;
      const playerBids = state.bidsHistory.filter(b => b.playerIndex === seat);
      const lastBid = playerBids.length > 0 ? playerBids[playerBids.length - 1] : null;

      if (isTurn) {
        if (this.announcementMode === 'minimal') {
          return '';
        }
        const bidderPlayer = state.players[seat];
        const isBidderHuman = bidderPlayer && !bidderPlayer.isBot;
        const turnLabel = seat === mySeat ? 'Your' : (seat === partnerSeat ? "Partner's" : `${bidderPlayer.name}'s`);
        if (seat === mySeat) {
          return `
            <div class="player-thinking-bubble your-turn" aria-label="Your Turn to Bid" title="Thinking">
              <span class="thinking-brain-icon">👉</span>
              <span class="thinking-label">Your Turn<span class="seat-human-sec" style="display: none !important;">${this.biddingCountdownSeconds}</span></span>
            </div>
          `;
        }
        if (seat === partnerSeat) {
          return `
            <div class="player-thinking-bubble partner-thinking" aria-label="Partner's Turn" title="Thinking">
              <span class="thinking-brain-icon">🛡️</span>
              <span class="thinking-label">Partner's Turn${isBidderHuman ? `<span class="seat-human-sec" style="display: none !important;">${this.biddingCountdownSeconds}</span>` : ` (<span class="seat-bot-sec">${this.botBiddingSeconds}</span>s)`}</span>
              ${!isBidderHuman ? `
              <span class="thinking-dots">
                <span class="dot dot-1"></span>
                <span class="dot dot-2"></span>
                <span class="dot dot-3"></span>
              </span>
              ` : ''}
            </div>
          `;
        }
        return `
          <div class="player-thinking-bubble bot-thinking" aria-label="Turn" title="Thinking">
            <span class="thinking-brain-icon">💭</span>
            <span class="thinking-label">Turn${isBidderHuman ? `<span class="seat-human-sec" style="display: none !important;">${this.biddingCountdownSeconds}</span>` : ` (<span class="seat-bot-sec">${this.botBiddingSeconds}</span>s)`}</span>
            ${!isBidderHuman ? `
            <span class="thinking-dots">
              <span class="dot dot-1"></span>
              <span class="dot dot-2"></span>
              <span class="dot dot-3"></span>
            </span>
            ` : ''}
          </div>
        `;
      }
      const isUs = seat === mySeat || seat === partnerSeat;
      const teamClass = isUs ? 'team-us' : 'team-them';
      if (isHighest) {
        return `<span class="seat-bid-tag highest ${teamClass}">🏆 Bid ${state.currentHighestBid}</span>`;
      }
      if (lastBid?.isPass) {
        return `<span class="seat-bid-tag pass ${teamClass}">Passed</span>`;
      }
      if (lastBid && !lastBid.isPass) {
        return `<span class="seat-bid-tag bid ${teamClass}">Bid ${lastBid.amount}</span>`;
      }
      return '';
    }

    // 2. TRUMP SELECTION PHASE
    if (state.phase === 'TRUMP_SELECTION') {
      const isSelector = state.currentTurnSeat === seat;
      if (isSelector) {
        if (this.announcementMode === 'minimal') {
          return '';
        }
        const selector = state.players[seat];
        const turnLabel = seat === mySeat ? 'Your' : (seat === partnerSeat ? "Partner's" : `${selector.name}'s`);
        if (seat === mySeat) {
          return `
            <div class="player-thinking-bubble your-turn" aria-label="Choose Trump" title="Thinking">
              <span class="thinking-brain-icon">🔒</span>
              <span class="thinking-label">Your Turn (Choose Trump)</span>
            </div>
          `;
        }
        if (seat === partnerSeat) {
          return `
            <div class="player-thinking-bubble partner-thinking" aria-label="Partner's Turn to Choose Trump" title="Thinking">
              <span class="thinking-brain-icon">🛡️</span>
              <span class="thinking-label">Partner's Turn (Trump)</span>
              <span class="thinking-dots">
                <span class="dot dot-1"></span>
                <span class="dot dot-2"></span>
                <span class="dot dot-3"></span>
              </span>
            </div>
          `;
        }
        return `
          <div class="player-thinking-bubble bot-thinking" aria-label="Choosing Trump" title="Thinking">
            <span class="thinking-brain-icon">🔒</span>
            <span class="thinking-label">Choosing Trump</span>
            <span class="thinking-dots">
              <span class="dot dot-1"></span>
              <span class="dot dot-2"></span>
              <span class="dot dot-3"></span>
            </span>
          </div>
        `;
      }
      return '';
    }

    // 3. TRICK PLAY (and other active gameplay phases)
    if (state.phase === 'PLAYING') {
      const isTurn = state.currentTurnSeat === seat;
      if (isTurn) {
        if (this.announcementMode === 'minimal') {
          return '';
        }
        const player = state.players[seat];
        const turnLabel = seat === mySeat ? 'Your' : (seat === partnerSeat ? "Partner's" : `${player.name}'s`);
        if (seat === mySeat) {
          return `
            <div class="player-thinking-bubble your-turn" aria-label="Your Turn to Play" title="Thinking">
              <span class="thinking-brain-icon">👉</span>
              <span class="thinking-label">Your Turn</span>
            </div>
          `;
        }
        if (seat === partnerSeat) {
          return `
            <div class="player-thinking-bubble partner-thinking" aria-label="Partner's Turn" title="Thinking">
              <span class="thinking-brain-icon">🛡️</span>
              <span class="thinking-label">Partner's Turn</span>
              <span class="thinking-dots">
                <span class="dot dot-1"></span>
                <span class="dot dot-2"></span>
                <span class="dot dot-3"></span>
              </span>
            </div>
          `;
        }
        return `
          <div class="player-thinking-bubble bot-thinking" aria-label="Thinking" title="Thinking">
            <span class="thinking-brain-icon">💭</span>
            <span class="thinking-label">Thinking...</span>
            <span class="thinking-dots">
              <span class="dot dot-1"></span>
              <span class="dot dot-2"></span>
              <span class="dot dot-3"></span>
            </span>
          </div>
        `;
      }
      return '';
    }

    return '';
  }

  private getSeatBiddingBadge(seat: PlayerSeat, state: GameState): string {
    return this.getSeatTurnBadge(seat, state);
  }

  public showPlayerJoinedNotification(name: string, avatar: string, roleName: string): void {
    const existing = document.getElementById('player-join-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'player-join-toast';
    toast.className = 'player-join-toast animate-join-pop';
    toast.innerHTML = `
      <span class="join-toast-icon">🎉</span>
      <span class="join-toast-avatar">${avatar}</span>
      <span class="join-toast-msg"><strong>${name}</strong> joined as <strong>${roleName}</strong>!</span>
    `;

    document.body.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('fade-out');
      setTimeout(() => toast.remove(), 400);
    }, 4500);
  }

  public showPlayerTakeoverToast(message: string, isAlert: boolean = true): void {
    const existing = document.getElementById('player-takeover-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'player-takeover-toast';
    toast.className = `player-join-toast player-takeover-toast animate-join-pop ${isAlert ? 'takeover-alert' : ''}`;
    toast.innerHTML = `
      <span class="join-toast-icon">${isAlert ? '🤖' : '⚠️'}</span>
      <span class="join-toast-msg">${message}</span>
    `;

    document.body.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('fade-out');
      setTimeout(() => toast.remove(), 400);
    }, 5500);
  }

  /**
   * Player's turn is displayed strictly in that screen (centerpiece card & table badges).
   * Full-screen takeover is avoided so cards in hand, felt table, and other players stay visible.
   */
  public showNextPlayerTurnTransition(_avatar: string, _name: string, _isMe: boolean): void {
    this.dismissNextPlayerTurnTransition();
  }

  public dismissNextPlayerTurnTransition(): void {
    this.clearTurnTransitionTimer();
    if (typeof document === 'undefined' || !document.body) return;
    const overlay = document.getElementById('next-player-turn-overlay');
    if (overlay) {
      overlay.remove();
    }
  }

  private clearTurnTransitionTimer(): void {
    if (this.turnTransitionTimeout) {
      clearTimeout(this.turnTransitionTimeout);
      this.turnTransitionTimeout = null;
    }
  }

  public setHint(hint: PlayHint | null): void {
    this.currentHint = hint;
    if (this.lastState) {
      this.render(this.lastState, this.lastSeat);
    }
  }

  public setHintsEnabled(enabled: boolean): void {
    this.hintsEnabled = enabled;
    if (!enabled) {
      this.currentHint = null;
    }
  }

  public setAnnouncementMode(mode: 'minimal' | 'detailed'): void {
    this.announcementMode = mode;
  }

  public setExperienceLevel(level: 'beginner' | 'experienced'): void {
    this.experienceLevel = level;
    if (level === 'experienced') {
      this.currentHint = null;
    }
  }

  public showEmojiBubble(seat: PlayerSeat, emoji: string): void {
    const seatEl = this.mountEl.querySelector(`[data-seat-id="${seat}"]`) as HTMLElement | null;
    if (!seatEl) return;
    seatEl.querySelectorAll('.seat-emoji-bubble').forEach(el => el.remove());
    const bubble = document.createElement('div');
    bubble.className = 'seat-emoji-bubble';
    bubble.textContent = emoji;
    seatEl.appendChild(bubble);
    setTimeout(() => bubble.remove(), 2250);
  }

  public setLobbyAlert(message: string): void {
    this.lobbyAlertMessage = message;
    if (this.lobbyAlertTimer) clearTimeout(this.lobbyAlertTimer);
    if (message) {
      this.lobbyAlertTimer = setTimeout(() => {
        this.lobbyAlertMessage = '';
        if (this.lastState && this.lastState.phase === 'LOBBY') {
          this.render(this.lastState, this.lastSeat);
        }
      }, 6000);
    }
    if (this.lastState) {
      this.render(this.lastState, this.lastSeat);
    }
  }

  public renderJoinStatusScreen(opts: {
    status: 'pending' | 'accepted' | 'declined' | 'room_full';
    roomId: string;
    message: string;
    onBackHome: () => void;
    onRetryRequest?: () => void;
  }): void {
    const meta: Record<string, { icon: string; badge: string; title: string; cls: string }> = {
      pending: { icon: '⏳', badge: 'PENDING APPROVAL', title: 'Waiting for Host Approval', cls: 'status-pending' },
      accepted: { icon: '✅', badge: 'ACCEPTED', title: 'Request Accepted!', cls: 'status-accepted' },
      declined: { icon: '❌', badge: 'DECLINED', title: 'Join Request Declined', cls: 'status-declined' },
      room_full: { icon: '🚫', badge: 'ROOM FULL', title: 'Room is Full', cls: 'status-room-full' }
    };
    const m = meta[opts.status] || meta.pending;
    this.mountEl.innerHTML = `
      <div class="guest-join-status-wrap">
        <div class="guest-join-status-card ${m.cls}" id="guest-join-status-card" data-join-status="${escapeHtml(opts.status)}">
          <div class="guest-status-badge ${m.cls}">${m.icon} ${m.badge}</div>
          <h2 class="guest-status-title">${m.title}</h2>
          <p class="guest-status-room">Room Code: <strong>${escapeHtml(opts.roomId)}</strong></p>
          <p class="guest-status-message" id="guest-status-message">${escapeHtml(opts.message)}</p>
          <div class="guest-status-actions">
            ${(opts.status === 'declined' || opts.status === 'room_full') && opts.onRetryRequest ? `
              <button type="button" class="btn btn-primary" id="btn-retry-join-request">🔄 Request Again</button>
            ` : ''}
            <button type="button" class="btn btn-secondary" id="btn-guest-back-home">← Back to Home</button>
          </div>
        </div>
      </div>
    `;
    this.mountEl.querySelector('#btn-guest-back-home')?.addEventListener('click', () => opts.onBackHome());
    this.mountEl.querySelector('#btn-retry-join-request')?.addEventListener('click', () => opts.onRetryRequest?.());
  }

  public showConnectionBanner(reconnecting: boolean): void {
    if (typeof document === 'undefined' || !document.body) return;
    const existing = document.getElementById('reconnect-pill-banner');
    if (!reconnecting) {
      if (existing) existing.remove();
      return;
    }
    if (!existing) {
      const banner = document.createElement('div');
      banner.id = 'reconnect-pill-banner';
      banner.className = 'reconnect-pill-banner';
      banner.textContent = '🔄 Connection lost — Reconnecting to your table...';
      document.body.appendChild(banner);
    }
  }

  public resetTurnTransitions(): void {
    this.lastActiveTurnSeat = null;
    this.lastActivePhase = null;
    this.lastActiveTrickNumber = 0;
    this.currentHint = null;
    this.lastTrumpRevealedState = false;
    this.dismissNextPlayerTurnTransition();
  }
}
