import { GameState, PlayerSeat, Suit, Card, PlayerStatsRecord } from '../../../shared/types.js';
import { SUITS, SUIT_SYMBOLS, SUIT_COLORS, MIN_BID, MAX_BID, getTeamForSeat, SEAT_NAMES } from '../../../shared/constants.js';
import { renderCardHTML } from './cards-renderer.js';
import { canAskToRevealTrump, getNormalizedHeartCounts } from '../../../shared/rules.js';
import { renderTeamProgressionSlotsHTML } from './progression-renderer.js';
import { getPublicOrigin, assetUrl } from '../utils/platform.js';
import { escapeHtml } from '../utils/sanitize.js';

export class ModalManager {
  private mountEl: HTMLElement;
  private activeTimer: any = null;

  constructor(mountEl: HTMLElement) {
    this.mountEl = mountEl;
  }

  public showBiddingModal(
    state: GameState,
    onBid: (amount: number) => void,
    onPass: () => void,
    mySeat?: PlayerSeat
  ): void {
    // Ensure any previous modal timer is cleared cleanly before opening bidding modal
    this.close();

    const minPossible = Math.min(MAX_BID, state.currentHighestBid === 0 ? MIN_BID : state.currentHighestBid + 1);
    const isMaxBidReached = state.currentHighestBid >= MAX_BID;
    let selectedBid = minPossible;

    const quickBids = isMaxBidReached
      ? []
      : [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28].filter(b => b >= minPossible && b <= MAX_BID);

    const seatToUse = mySeat !== undefined ? mySeat : (state.biddingTurnSeat ?? 0);
    const handCards = state.players[seatToUse]?.hand || [];
    const handPoints = handCards.reduce((sum, c) => sum + (c.pointValue || 0), 0);

    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-bidding">
          <div class="modal-header">
            <h3>🃏 Your Turn to Bid</h3>
            <span class="modal-badge gold">Bidding Phase</span>
          </div>

          <div class="modal-body">
            <!-- 30-Second Rule Timer for Human Player -->
            <div class="modal-timer-container">
              <div class="modal-timer-header">
                <span class="timer-clock-icon">⏱️</span>
                <span>Time to Bid: <strong id="modal-bid-timer-num">30</strong>s</span>
                <span class="timer-sub-hint">(Auto-passes at 0s)</span>
              </div>
              <div class="bidding-timer-bar-track">
                <div class="bidding-timer-bar-fill" id="modal-bid-timer-bar-fill" style="width: 100%;"></div>
              </div>
            </div>

            <!-- All 4 Dealt Cards Preview Section -->
            <div class="bidding-cards-preview-section">
              <div class="bidding-cards-preview-header">
                <span class="bidding-cards-preview-title">🃏 Your 4 Dealt Cards</span>
                <span class="bidding-cards-preview-pts"><strong>${handPoints}</strong> pts in hand</span>
              </div>
              <div class="bidding-cards-preview-grid">
                ${handCards.map(c => `
                  <div class="bidding-card-thumb" aria-label="${c.rank} of ${c.suit} (${c.pointValue || 0} pts)">
                    ${renderCardHTML(c, { isPlayable: false })}
                  </div>
                `).join('')}
              </div>
            </div>

            <p class="bidding-subtitle">
              Current Highest Bid: <strong>${state.currentHighestBid === 0 ? `None (Start at ${MIN_BID})` : `${state.currentHighestBid} pts`}</strong>
            </p>

            <!-- Quick Bid Pills for Fast Mobile Play -->
            <div class="quick-bid-pills" id="quick-bid-pills-container">
              ${quickBids.map(b => `
                <button class="btn-quick-bid ${b === selectedBid ? 'active' : ''}" data-bid="${b}" type="button">${b}</button>
              `).join('')}
            </div>

            <div class="bid-helper-text">
              <strong>Card Points:</strong> J=3 • 9=2 • A=1 • 10=1 (28 pts). <strong>After Bidding:</strong> Defending team can declare <strong>Double (2× / 2 ❤️)</strong> → Bidding team can reply <strong>Double of Double (4× / 4 ❤️)</strong>.
            </div>

            <!-- Bids History -->
            <div class="bids-history-list">
              ${state.bidsHistory.map(b => `
                <div class="bid-history-item ${b.isPass ? 'is-pass' : 'is-bid'}">
                  <span>${state.players[b.playerIndex].name}</span>
                  <strong>${b.isPass ? 'Passed' : `Bid ${b.amount}`}</strong>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="modal-footer">
            <button class="btn btn-secondary" id="btn-action-pass" type="button">Pass</button>
            <button class="btn btn-primary" id="btn-action-place-bid" type="button">Place Bid (${selectedBid})</button>
          </div>
        </div>
      </div>
    `;

    const lbl = this.mountEl.querySelector('#lbl-bid-amount') as HTMLElement;
    const btnPlace = this.mountEl.querySelector('#btn-action-place-bid') as HTMLButtonElement;
    const btnMinus = this.mountEl.querySelector('#btn-bid-minus') as HTMLButtonElement;
    const btnPlus = this.mountEl.querySelector('#btn-bid-plus') as HTMLButtonElement;
    const quickPillContainer = this.mountEl.querySelector('#quick-bid-pills-container');

    const updateDisplay = () => {
      if (lbl) lbl.textContent = selectedBid.toString();
      if (btnPlace) {
        btnPlace.disabled = isMaxBidReached || selectedBid > MAX_BID;
        btnPlace.textContent = isMaxBidReached ? `Max Bid (${MAX_BID})` : `Place Bid (${selectedBid})`;
      }
      if (btnMinus) btnMinus.disabled = isMaxBidReached || selectedBid <= minPossible;
      if (btnPlus) btnPlus.disabled = isMaxBidReached || selectedBid >= MAX_BID;

      if (quickPillContainer) {
        quickPillContainer.querySelectorAll('.btn-quick-bid').forEach(pill => {
          const b = parseInt(pill.getAttribute('data-bid') || '0', 10);
          if (b === selectedBid) {
            pill.classList.add('active');
          } else {
            pill.classList.remove('active');
          }
        });
      }
    };

    updateDisplay();

    // Quick bid pills event
    quickPillContainer?.querySelectorAll('.btn-quick-bid').forEach(pill => {
      pill.addEventListener('click', () => {
        const b = parseInt(pill.getAttribute('data-bid') || '0', 10);
        if (b >= minPossible && b <= MAX_BID) {
          selectedBid = b;
          updateDisplay();
        }
      });
    });

    btnMinus?.addEventListener('click', () => {
      if (selectedBid > minPossible) {
        selectedBid--;
        updateDisplay();
      }
    });

    btnPlus?.addEventListener('click', () => {
      if (selectedBid < MAX_BID) {
        selectedBid++;
        updateDisplay();
      }
    });

    // 30-Second Rule for human player (tracked via activeTimer so close() always cancels it cleanly)
    let secondsRemaining = 30;
    const timerInterval = setInterval(() => {
      secondsRemaining--;
      const numEl = this.mountEl.querySelector('#modal-bid-timer-num');
      if (numEl) numEl.textContent = Math.max(0, secondsRemaining).toString();
      const barFill = this.mountEl.querySelector('#modal-bid-timer-bar-fill') as HTMLElement;
      if (barFill) {
        const pct = Math.max(0, (secondsRemaining / 30) * 100);
        barFill.style.width = `${pct}%`;
      }
      if (secondsRemaining <= 0) {
        clearInterval(timerInterval);
        this.activeTimer = null;
        this.close();
        onPass();
      }
    }, 1000);
    this.activeTimer = timerInterval;

    const cleanupTimer = () => {
      clearInterval(timerInterval);
      if (this.activeTimer === timerInterval) {
        this.activeTimer = null;
      }
    };

    btnPlace?.addEventListener('click', () => {
      if (isMaxBidReached || selectedBid < MIN_BID || selectedBid > MAX_BID) return;
      cleanupTimer();
      this.close();
      onBid(selectedBid);
    });

    this.mountEl.querySelector('#btn-action-pass')?.addEventListener('click', () => {
      cleanupTimer();
      this.close();
      onPass();
    });
  }

  public showTrumpSelectionModal(
    cards: Card[],
    onSelectTrump: (suit: Suit, cardId: string) => void
  ): void {
    let selectedCard: Card = cards[0];

    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-trump-select">
          <div class="modal-header">
            <h3>👑 Choose Trump Suit</h3>
            <span class="modal-badge gold">Bid Winner</span>
          </div>

          <div class="modal-body">
            <div class="trump-selection-instruction-box">
              <p class="trump-selection-instruction-text">
                Select one of your 4 dealt cards. Its suit will become the <strong>Concealed Trump</strong> for this round:
              </p>
            </div>

            <div class="trump-card-selection-grid">
              ${cards.map((c, idx) => `
                <div class="trump-select-card-wrapper ${idx === 0 ? 'selected' : ''}" data-card-id="${c.id}" role="button" tabindex="0" aria-label="Select ${c.rank} of ${c.suit}">
                  ${renderCardHTML(c, { isPlayable: true, isSelected: idx === 0 })}
                </div>
              `).join('')}
            </div>

            <div class="selected-trump-preview-box">
              <span>Selected Trump Suit: </span>
              <strong id="lbl-selected-suit" style="color: ${SUIT_COLORS[selectedCard.suit]};">
                ${SUIT_SYMBOLS[selectedCard.suit]} ${selectedCard.suit}
              </strong>
            </div>
          </div>

          <div class="modal-footer">
            <button class="btn btn-primary" id="btn-confirm-trump" type="button">Confirm Trump & Deal Next 4</button>
          </div>
        </div>
      </div>
    `;

    const lblSuit = this.mountEl.querySelector('#lbl-selected-suit') as HTMLElement;

    this.mountEl.querySelectorAll('.trump-select-card-wrapper').forEach(wrapper => {
      const handleSelect = () => {
        const id = wrapper.getAttribute('data-card-id');
        const found = cards.find(c => c.id === id);
        if (found) {
          selectedCard = found;
          this.mountEl.querySelectorAll('.trump-select-card-wrapper').forEach(w => {
            w.classList.remove('selected');
            const cardEl = w.querySelector('.game-card');
            if (cardEl) cardEl.classList.remove('is-selected');
          });
          wrapper.classList.add('selected');
          const cardEl = wrapper.querySelector('.game-card');
          if (cardEl) cardEl.classList.add('is-selected');

          if (lblSuit) {
            lblSuit.innerHTML = `${SUIT_SYMBOLS[selectedCard.suit]} ${selectedCard.suit}`;
            lblSuit.style.color = SUIT_COLORS[selectedCard.suit];
          }
        }
      };

      wrapper.addEventListener('click', handleSelect);
      wrapper.addEventListener('touchend', (e) => {
        e.preventDefault();
        handleSelect();
      });
    });

    this.mountEl.querySelector('#btn-confirm-trump')?.addEventListener('click', () => {
      this.close();
      onSelectTrump(selectedCard.suit, selectedCard.id);
    });
  }

  public showTrumpStatusModal(state: GameState, mySeat: PlayerSeat, onAskReveal?: () => void): void {
    const trump = state.trump;
    const isRevealed = trump.isRevealed;
    const isBidder = trump.bidderSeat === mySeat;
    const bidder = trump.bidderSeat !== undefined ? state.players[trump.bidderSeat] : null;
    const isMyTurn = state.currentTurnSeat === mySeat && state.phase === 'PLAYING';
    const myPlayer = state.players[mySeat];
    const canReveal = myPlayer ? canAskToRevealTrump(myPlayer.hand, state.currentTrick, trump, mySeat) : false;

    const suitSymbol = trump.suit ? SUIT_SYMBOLS[trump.suit] : '?';
    const isRed = trump.suit === 'HEARTS' || trump.suit === 'DIAMONDS';
    const suitColor = isRed ? '#f87171' : '#f8fafc';

    let headerTitle = '🔒 Trump Status';
    let bodyContentHTML = '';

    if (isRevealed) {
      headerTitle = '🔓 Trump is Revealed!';
      const revealer = trump.revealerSeat !== undefined ? state.players[trump.revealerSeat] : null;
      const cardDisplayHTML = trump.card
        ? `<div class="trump-card-spotlight-wrapper" style="margin: 8px 0; display: flex; justify-content: center;">
            ${renderCardHTML(trump.card, { extraClass: 'trump-revealed-modal-card' })}
           </div>`
        : `
          <div class="trump-modal-icon" style="color: ${suitColor};">${suitSymbol}</div>
          <div class="trump-modal-suit-title" style="color: ${suitColor};">${trump.suit}</div>
        `;
      bodyContentHTML = `
        <div class="trump-modal-card-display">
          ${cardDisplayHTML}
          <div class="trump-modal-sub">
            Revealed in Trick #${trump.revealedInTrick || 1} ${revealer ? `by <strong>${revealer.name}</strong>` : ''}
          </div>
        </div>
        <p class="trump-modal-explanation">
          Trump is now active for all remaining tricks! You may play trump cards to cut and win tricks.
        </p>
      `;
    } else if (isBidder) {
      headerTitle = '🔒 Your Secret Trump';
      bodyContentHTML = `
        <div class="trump-modal-card-display">
          <div class="trump-modal-icon" style="color: ${suitColor};">${suitSymbol}</div>
          <div class="trump-modal-suit-title" style="color: ${suitColor};">${trump.suit}</div>
          <div class="trump-modal-sub">
            Bid Winner: <strong>You</strong> (${state.currentHighestBid} pts)
          </div>
        </div>
        <p class="trump-modal-explanation">
          This card is kept face-down and secret from opponents until someone asks to reveal it.
        </p>
        ${canReveal ? `
          <div class="trump-modal-action-row" style="margin-top: 12px;">
            <button class="btn-trump-modal-reveal" id="btn-modal-ask-reveal" type="button">
              🔓 Reveal Trump Now
            </button>
          </div>
        ` : ''}
      `;
    } else if (canReveal) {
      headerTitle = '🔓 Ready to Reveal Trump!';
      bodyContentHTML = `
        <div class="trump-modal-status-badge can-reveal">
          ✨ You have no cards of the led suit (${state.currentTrick?.leadSuit || 'None'})!
        </div>
        <p class="trump-modal-explanation">
          You are legally allowed to ask to reveal the concealed trump right now. If you hold any cards of the trump suit, you can cut and win this trick!
        </p>
        <div class="trump-modal-action-row" style="margin-top: 12px;">
          <button class="btn-trump-modal-reveal" id="btn-modal-ask-reveal" type="button">
            🔓 Ask to Reveal Trump Now
          </button>
        </div>
      `;
    } else {
      headerTitle = '🔒 Trump is Concealed';
      let reasonText = '';
      if (!isMyTurn) {
        reasonText = 'Trump can only be asked on your turn when a suit has been led and you have no cards of that suit in hand.';
      } else if (state.currentTrick && state.currentTrick.cards.length === 0) {
        reasonText = 'You are leading this trick. Play a card to lead the trick. Trump can be asked when a suit is led and you have no cards of that suit in hand.';
      } else if (state.currentTrick && state.currentTrick.leadSuit) {
        const lead = state.currentTrick.leadSuit;
        reasonText = `The led suit is <strong>${lead}</strong>. You have ${lead} in your hand! Under 28 rules, you must follow suit. Trump can only be asked when you have no cards in hand of the same suit.`;
      } else {
        reasonText = 'Trump can be asked to reveal when you have no cards in hand of the led suit.';
      }

      bodyContentHTML = `
        <div class="trump-modal-card-display">
          <div class="trump-modal-icon">🔒</div>
          <div class="trump-modal-suit-title">Concealed</div>
          <div class="trump-modal-sub">
            Chosen by: ${bidder ? `<strong>${escapeHtml(bidder.name)}</strong>` : 'Bidder'} (${state.currentHighestBid} pts)
          </div>
        </div>
        <div class="trump-modal-explanation-box">
          <p>${reasonText}</p>
        </div>
      `;
    }

    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-trump-info">
          <div class="modal-header">
            <h3>${headerTitle}</h3>
            <button class="modal-close-btn" id="btn-close-modal">✕</button>
          </div>
          <div class="modal-body">
            ${bodyContentHTML}
            <div class="modal-footer" style="margin-top: 18px; text-align: center;">
              <button class="btn-modal-close" id="btn-close-trump-modal" type="button" style="padding: 8px 24px; border-radius: 9999px; background: rgba(255,255,255,0.12); border: 1px solid rgba(255,255,255,0.2); color: #fff; font-weight: 800; cursor: pointer;">
                Close
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const closeHandlers = () => this.close();
    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', closeHandlers);
    this.mountEl.querySelector('#btn-close-trump-modal')?.addEventListener('click', closeHandlers);

    const btnModalReveal = this.mountEl.querySelector('#btn-modal-ask-reveal');
    if (btnModalReveal) {
      const handleModalReveal = (e: Event) => {
        e.preventDefault();
        this.close();
        onAskReveal?.();
      };
      btnModalReveal.addEventListener('click', handleModalReveal);
      btnModalReveal.addEventListener('touchend', handleModalReveal);
    }
  }

  /**
   * Prominent Trump Revealed Announcement Modal
   * Displays the revealed trump card prominently with suit, revealer, and rule reminder
   */
  public showTrumpRevealedAnnouncement(
    suit: Suit,
    card?: Card,
    revealerName?: string,
    trickNumber: number = 1,
    onDismiss?: () => void
  ): void {
    const isRed = suit === 'HEARTS' || suit === 'DIAMONDS';
    const suitSymbol = SUIT_SYMBOLS[suit];
    const suitColor = isRed ? '#ef4444' : '#f8fafc';

    const cardHTML = card
      ? renderCardHTML(card, { extraClass: 'trump-revealed-announcement-card' })
      : `
        <div class="trump-modal-icon" style="color: ${suitColor}; font-size: 3.5rem;">${suitSymbol}</div>
        <div class="trump-modal-suit-title" style="color: ${suitColor}; font-size: 1.5rem; font-weight: 900;">${suit}</div>
      `;

    this.mountEl.innerHTML = `
      <div class="modal-backdrop modal-trump-revealed-backdrop" role="dialog" aria-modal="true" aria-label="Trump Card Revealed">
        <div class="modal-card modal-trump-revealed-card">
          <div class="modal-header">
            <h3 style="color: #fbbf24; font-size: 1.25rem; font-weight: 900;">🔓 TRUMP CARD REVEALED!</h3>
          </div>
          <div class="modal-body" style="display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; padding: 16px;">
            <div class="trump-announcement-sub" style="font-size: 0.95rem; color: #cbd5e1;">
              ${revealerName ? `<strong>${escapeHtml(revealerName)}</strong> asked for Trump in Trick #${trickNumber}!` : `Trump was asked in Trick #${trickNumber}!`}
            </div>

            <div class="trump-card-spotlight-wrapper">
              ${cardHTML}
              <div class="trump-suit-callout-pill" style="display: inline-flex; align-items: center; gap: 6px; padding: 5px 16px; border-radius: 9999px; background: rgba(15, 23, 42, 0.95); border: 2px solid ${isRed ? '#f87171' : '#38bdf8'}; font-weight: 900; font-size: 1.1rem; color: ${suitColor}; box-shadow: 0 4px 14px rgba(0,0,0,0.6);">
                <span style="font-size: 1.25rem;">${suitSymbol}</span>
                <span>TRUMP: ${suit}</span>
              </div>
            </div>

            <p class="trump-rule-reminder" style="font-size: 0.88rem; color: #94a3b8; line-height: 1.5; margin: 0; max-width: 340px;">
              Trump is now <strong>active</strong>! Any player void in the led suit may play a trump card to cut and capture tricks.
            </p>
          </div>
          <div class="modal-footer" style="display: flex; justify-content: center; width: 100%; margin-top: 14px;">
            <button class="btn btn-primary" id="btn-dismiss-trump-reveal" type="button" style="min-width: 170px; font-weight: 800; font-size: 1rem; padding: 10px 24px; border-radius: 10px;">
              Continue Playing
            </button>
          </div>
        </div>
      </div>
    `;

    let timer: any = null;
    const dismiss = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      this.close();
      onDismiss?.();
    };

    // Auto-dismiss after 4.5 seconds so game flows naturally without getting stuck
    timer = setTimeout(dismiss, 4500);

    const btn = this.mountEl.querySelector('#btn-dismiss-trump-reveal');
    if (btn) {
      btn.addEventListener('click', dismiss);
      btn.addEventListener('touchend', dismiss);
    }

    const backdrop = this.mountEl.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) dismiss();
      });
    }
  }

  public showScoreboardModal(state: GameState): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-scoreboard">
          <div class="modal-header">
            <h3>📊 Match Scoreboard</h3>
            <button class="modal-close-btn" id="btn-close-modal">✕</button>
          </div>

          <div class="modal-body">
            <div class="match-overview-cards">
              <div class="match-team-card gold">
                <h4>🛡️ Team South & North</h4>
                <div class="match-score-big">${getNormalizedHeartCounts(state.teams[0]).blackHearts > 0 ? `${getNormalizedHeartCounts(state.teams[0]).blackHearts}/6 🖤` : `${getNormalizedHeartCounts(state.teams[0]).redHearts}/6 ❤️`}</div>
                <div style="margin: 8px 0; display: flex; justify-content: center;">
                  ${renderTeamProgressionSlotsHTML(state.teams[0], { variant: 'modal', roundNumber: state.roundNumber, animateRound: false })}
                </div>
                <div class="match-sub-label">Current Round: ${state.teams[0].currentRoundPoints} pts</div>
              </div>
              <div class="match-team-card red">
                <h4>⚔️ Team East & West</h4>
                <div class="match-score-big">${getNormalizedHeartCounts(state.teams[1]).blackHearts > 0 ? `${getNormalizedHeartCounts(state.teams[1]).blackHearts}/6 🖤` : `${getNormalizedHeartCounts(state.teams[1]).redHearts}/6 ❤️`}</div>
                <div style="margin: 8px 0; display: flex; justify-content: center;">
                  ${renderTeamProgressionSlotsHTML(state.teams[1], { variant: 'modal', roundNumber: state.roundNumber, animateRound: false })}
                </div>
                <div class="match-sub-label">Current Round: ${state.teams[1].currentRoundPoints} pts</div>
              </div>
            </div>

            <h4 style="margin: 20px 0 10px; color: #38bdf8;">Round History</h4>
            <div class="round-history-table-wrapper">
              <table class="scoreboard-table">
                <thead>
                  <tr>
                    <th>Rnd</th>
                    <th>Bidder</th>
                    <th>Bid</th>
                    <th>Trump</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.roundResults.length === 0 ? '<tr><td colspan="5" style="text-align: center; color: #94a3b8;">No completed rounds yet.</td></tr>' : ''}
                  ${state.roundResults.map(r => {
                    const mult = r.multiplier === 4 ? 4 : (r.multiplier === 2 ? 2 : 1);
                    const multTag = mult > 1 ? ` (${mult}×)` : '';
                    const bidderTeam = state.players[r.bidderSeat]?.team === 0 ? 'S+N' : 'E+W';
                    return `
                      <tr>
                        <td>#${r.roundNumber}</td>
                        <td>${escapeHtml(state.players[r.bidderSeat].name)} (${bidderTeam})</td>
                        <td>${r.bidAmount} pts${multTag}</td>
                        <td>${SUIT_SYMBOLS[r.trumpSuit]} ${r.trumpSuit}</td>
                        <td style="color: ${r.bidderSuccess ? '#10b981' : '#ef4444'}; font-weight: 700;">
                          ${r.bidderSuccess ? `WON (+${mult} ❤️)` : `FAILED (-${mult} ❤️)`}
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', () => this.close());
  }

  public showRulesModal(): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-rules">
          <div class="modal-header">
            <div style="display: flex; align-items: center; gap: 10px;">
              <img src="${assetUrl('logo.png')}" alt="28 Cards-Gnanamai Logo" style="width: 32px; height: 32px; border-radius: 6px; object-fit: cover;" />
              <h3 style="margin: 0;">28 Cards-Gnanamai Rules &amp; Guide</h3>
            </div>
            <button class="modal-close-btn" id="btn-close-modal">✕</button>
          </div>

          <div class="modal-body" style="max-height: 70vh; overflow-y: auto;">
            <h4>1. Objective</h4>
            <p><strong>28 Cards-Gnanamai</strong> is a classic 4-player trick-taking game played with 32 cards. Two fixed partnerships (South & North vs East & West) compete to win tricks and accumulate point cards.</p>

            <h4>2. Card Points (Total 28 Points in Deck)</h4>
            <div class="rules-table-wrapper">
              <table class="scoreboard-table">
                <thead>
                  <tr>
                    <th>Card Rank</th>
                    <th>Point Value</th>
                    <th>Rank Hierarchy</th>
                  </tr>
                </thead>
                <tbody>
                  <tr><td><strong>Jack (J)</strong></td><td><strong>3 Points</strong> each (12 total)</td><td>Highest Rank (8)</td></tr>
                  <tr><td><strong>Nine (9)</strong></td><td><strong>2 Points</strong> each (8 total)</td><td>Rank 7</td></tr>
                  <tr><td><strong>Ace (A)</strong></td><td><strong>1 Point</strong> each (4 total)</td><td>Rank 6</td></tr>
                  <tr><td><strong>Ten (10)</strong></td><td><strong>1 Point</strong> each (4 total)</td><td>Rank 5</td></tr>
                  <tr><td><strong>King (K)</strong></td><td>0 Points</td><td>Rank 4</td></tr>
                  <tr><td><strong>Queen (Q)</strong></td><td>0 Points</td><td>Rank 3</td></tr>
                  <tr><td><strong>Eight (8)</strong></td><td>0 Points</td><td>Rank 2</td></tr>
                  <tr><td><strong>Seven (7)</strong></td><td>0 Points</td><td>Lowest Rank (1)</td></tr>
                </tbody>
              </table>
            </div>

            <h4>3. Bidding</h4>
            <p>Each player is dealt 4 cards. Bidding starts at <strong>16 points</strong> up to <strong>28 points</strong>. The highest bidder wins and sets the Trump suit face-down (Concealed Trump).</p>

            <h4>4. Trump Reveal & Trick Play</h4>
            <p>Players must follow suit if able. If a player has no cards of the suit led, they can ask to <strong>Reveal Trump</strong>. Once revealed, they must play a trump card to cut and capture the trick!</p>

            <h4>5. Game Stakes</h4>
            <p>Bidder team wins game points if they reach their bid, or loses points if they fail.</p>

            <div style="
              margin-top: 24px;
              padding: 14px 16px;
              border-radius: 12px;
              background: linear-gradient(135deg, rgba(251,191,36,0.08) 0%, rgba(15,23,42,0.6) 100%);
              border: 1px solid rgba(251,191,36,0.3);
              text-align: center;
            ">
              <div style="font-size: 1.1rem; margin-bottom: 4px;">🎨</div>
              <div style="font-size: 0.78rem; color: #94a3b8; margin-bottom: 2px; letter-spacing: 0.03em; text-transform: uppercase; font-weight: 700;">Designed &amp; Created by</div>
              <div style="font-size: 1.05rem; font-weight: 900; color: #fbbf24; letter-spacing: 0.04em; text-shadow: 0 0 10px rgba(251,191,36,0.5);">Neha</div>
              <div style="font-size: 0.68rem; color: #64748b; margin-top: 4px;">28 Cards-Gnanamai · Gnanam AI</div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', () => this.close());
  }

  public showMultiplayerModal(
    onCreateRoom: () => void,
    onJoinRoom: (roomId: string) => void
  ): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-multiplayer">
          <div class="modal-header">
            <div style="display: flex; align-items: center; gap: 10px;">
              <img src="${assetUrl('logo.png')}" alt="28 Cards-Gnanamai Logo" style="width: 32px; height: 32px; border-radius: 6px; object-fit: cover;" />
              <h3 style="margin: 0;">Online Multiplayer &amp; Private Tables</h3>
            </div>
            <button class="modal-close-btn" id="btn-close-modal">✕</button>
          </div>

          <div class="modal-body">
            <div class="multiplayer-options-grid">
              <div class="multiplayer-box">
                <h4>🏆 Host Private Room</h4>
                <p>Create a 4-letter room code and invite friends on mobile or desktop.</p>
                <button class="btn btn-primary" id="btn-create-private-table" type="button" style="width: 100%; margin-top: 10px;">
                  Create Private Table
                </button>
              </div>

              <div class="multiplayer-box">
                <h4>🔑 Join with Room Code</h4>
                <p>Enter the 4-character room code from your partner or friend.</p>
                <div style="display: flex; gap: 8px; margin-top: 10px;">
                  <input type="text" id="input-join-code" class="modal-text-input" placeholder="e.g. 28AB" maxlength="6" />
                  <button class="btn btn-secondary" id="btn-join-private-table" type="button">Join</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', () => this.close());
    this.mountEl.querySelector('#btn-create-private-table')?.addEventListener('click', () => {
      this.close();
      onCreateRoom();
    });
    this.mountEl.querySelector('#btn-join-private-table')?.addEventListener('click', () => {
      const input = this.mountEl.querySelector('#input-join-code') as HTMLInputElement;
      const code = input ? input.value.trim().toUpperCase() : '';
      if (code) {
        this.close();
        onJoinRoom(code);
      }
    });
  }

  public showBiddingRecapModal(state: GameState, mySeat: PlayerSeat): void {
    const highestBidder = state.highestBidderSeat !== undefined ? state.players[state.highestBidderSeat] : null;
    const isLeaderUs = highestBidder && (highestBidder.seat === 0 || highestBidder.seat === 2);
    const leaderDisplayName = highestBidder
      ? (highestBidder.seat === mySeat ? 'You' : (highestBidder.seat === ((mySeat + 2) % 4) ? 'Partner' : highestBidder.name))
      : 'None';

    const stakePoints = state.currentHighestBid >= 28 ? 3 : (state.currentHighestBid >= 20 ? 2 : 1);

    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-bidding-recap" style="max-width: 480px; width: 92%;">
          <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 12px;">
            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 1.4rem;">📜</span>
              <h3 style="margin: 0; font-size: 1.2rem; font-weight: 800; color: #f1f5f9;">Round ${state.roundNumber} Bidding Recap</h3>
            </div>
            <button class="modal-close-btn" id="btn-close-modal" aria-label="Close">✕</button>
          </div>

          <div class="modal-body" style="padding: 16px 0; max-height: 70vh; overflow-y: auto;">
            <!-- Winning Bid Summary -->
            <div class="recap-winner-card ${isLeaderUs ? 'team-us' : 'team-them'}" style="background: ${isLeaderUs ? 'rgba(251, 191, 36, 0.12)' : 'rgba(239, 68, 68, 0.12)'}; border: 1.5px solid ${isLeaderUs ? 'rgba(251, 191, 36, 0.45)' : 'rgba(239, 68, 68, 0.45)'}; border-radius: 14px; padding: 14px 16px; margin-bottom: 16px; display: flex; align-items: center; gap: 14px;">
              <span style="font-size: 2.2rem; flex-shrink: 0;">${highestBidder ? highestBidder.avatar : '🎯'}</span>
              <div style="flex: 1;">
                <div style="font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; color: ${isLeaderUs ? '#fbbf24' : '#f87171'}; font-weight: 800;">
                  ${highestBidder ? 'Winning Bid / Trump Maker' : 'Bidding in Progress'}
                </div>
                <div style="font-size: 1.15rem; font-weight: 900; color: #fff; margin-top: 2px;">
                  ${highestBidder ? `${leaderDisplayName}: ${state.currentHighestBid} pts` : 'Minimum opening bid: 16 pts'}
                </div>
                <div style="font-size: 0.82rem; color: #94a3b8; margin-top: 2px;">
                  ${highestBidder 
                    ? `${isLeaderUs ? '🛡️ Our Team (S+N)' : '⚔️ Opponent Team (E+W)'} needs ${state.currentHighestBid} of 28 pts (${stakePoints} match pt${stakePoints > 1 ? 's' : ''} at stake)` 
                    : 'Players take turns bidding or passing clockwise.'}
                </div>
              </div>
            </div>

            <!-- Complete Chronological Bidding Log -->
            <div class="recap-log-section">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding: 0 4px;">
                <span style="font-size: 0.82rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; color: #94a3b8;">
                  Round Bidding History (${state.bidsHistory.length} action${state.bidsHistory.length !== 1 ? 's' : ''})
                </span>
                <span style="font-size: 0.78rem; color: #64748b;">Chronological</span>
              </div>

              ${state.bidsHistory.length === 0 ? `
                <div style="text-align: center; padding: 24px 12px; color: #64748b; font-size: 0.9rem; background: rgba(0,0,0,0.2); border-radius: 12px;">
                  No bids recorded yet for this round.
                </div>
              ` : `
                <div class="recap-history-items-container" style="display: flex; flex-direction: column; gap: 8px;">
                  ${state.bidsHistory.map((b, idx) => {
                    const p = state.players[b.playerIndex];
                    const isUs = b.playerIndex === 0 || b.playerIndex === 2;
                    const isMe = b.playerIndex === mySeat;
                    const isWinner = highestBidder && b.playerIndex === highestBidder.seat && b.amount === state.currentHighestBid && !b.isPass;
                    const pName = isMe ? 'You' : (b.playerIndex === ((mySeat + 2) % 4) ? 'Partner' : p.name);

                    return `
                      <div class="recap-log-row" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-radius: 10px; background: ${isWinner ? (isUs ? 'rgba(251, 191, 36, 0.18)' : 'rgba(239, 68, 68, 0.18)') : 'rgba(255, 255, 255, 0.05)'}; border: 1px solid ${isWinner ? (isUs ? 'rgba(251, 191, 36, 0.4)' : 'rgba(239, 68, 68, 0.4)') : 'rgba(255, 255, 255, 0.08)'};">
                        <div style="display: flex; align-items: center; gap: 10px;">
                          <span style="font-size: 0.75rem; font-weight: 700; color: #64748b; min-width: 20px;">#${idx + 1}</span>
                          <span style="font-size: 1.3rem;">${p.avatar}</span>
                          <div>
                            <div style="font-size: 0.92rem; font-weight: 800; color: #f8fafc;">
                              ${pName} ${isWinner ? '🏆' : ''}
                            </div>
                            <div style="font-size: 0.74rem; color: ${isUs ? '#fbbf24' : '#f87171'};">
                              ${isUs ? '🛡️ Team Us' : '⚔️ Opponent'}
                            </div>
                          </div>
                        </div>

                        <div style="display: flex; align-items: center; gap: 6px;">
                          ${b.isPass ? `
                            <span style="display: inline-block; padding: 4px 10px; border-radius: 6px; background: rgba(71, 85, 105, 0.35); border: 1px solid rgba(148, 163, 184, 0.25); color: #cbd5e1; font-weight: 700; font-size: 0.84rem;">
                              Passed
                            </span>
                          ` : `
                            <span style="display: inline-block; padding: 4px 12px; border-radius: 6px; background: ${isUs ? 'rgba(251, 191, 36, 0.25)' : 'rgba(239, 68, 68, 0.25)'}; border: 1px solid ${isUs ? '#fbbf24' : '#ef4444'}; color: #fff; font-weight: 900; font-size: 0.95rem;">
                              ${b.amount} pts
                            </span>
                          `}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>

            <!-- Stakes & Scoring Guide -->
            <div style="margin-top: 16px; padding: 12px 14px; border-radius: 10px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.06); font-size: 0.8rem; color: #94a3b8; line-height: 1.5;">
              <strong style="color: #cbd5e1;">28 Game Scoring Rules:</strong>
              <div style="display: flex; justify-content: space-between; margin-top: 6px; font-size: 0.78rem;">
                <span>• Bid 16–19: <strong>±1 pt</strong></span>
                <span>• Bid 20–27: <strong>±2 pts</strong></span>
                <span>• Bid 28: <strong>±3 pts</strong></span>
              </div>
            </div>
          </div>

          <div class="modal-footer" style="padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; justify-content: center;">
            <button class="btn btn-primary" id="btn-close-bidding-recap" type="button" style="min-width: 160px; font-weight: 800; padding: 10px 24px; border-radius: 9999px;">
              Back to Table
            </button>
          </div>
        </div>
      </div>
    `;

    const closeHandler = () => this.close();
    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', closeHandler);
    this.mountEl.querySelector('#btn-close-bidding-recap')?.addEventListener('click', closeHandler);
  }

  public showExitConfirmModal(onConfirm: () => void): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-exit-confirm" style="max-width: 440px; text-align: center; border: 1px solid rgba(239, 68, 68, 0.45); box-shadow: 0 16px 36px rgba(0, 0, 0, 0.65);">
          <div class="modal-header" style="justify-content: center; border-bottom: none; padding-bottom: 0;">
            <div style="font-size: 3rem; margin: 4px 0 8px;">🚪</div>
          </div>
          <div class="modal-body" style="padding-top: 0;">
            <h3 style="color: #f87171; font-size: 1.4rem; font-weight: 800; margin-bottom: 10px;">Exit Table?</h3>
            <p style="color: #cbd5e1; font-size: 0.95rem; line-height: 1.5; margin-bottom: 24px;">
              Are you sure you want to leave the table? Your current game session will be abandoned and reset.
            </p>
            <div style="display: flex; gap: 12px; justify-content: center;">
              <button class="btn btn-secondary" id="btn-cancel-exit" type="button" style="padding: 10px 20px; border-radius: 8px; font-weight: 600; cursor: pointer;">
                Stay in Game
              </button>
              <button class="btn btn-danger" id="btn-confirm-exit" type="button" style="background: #dc2626; color: white; padding: 10px 22px; border-radius: 8px; font-weight: 700; border: none; box-shadow: 0 4px 12px rgba(220, 38, 38, 0.4); cursor: pointer;">
                Yes, Exit Table
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector('#btn-cancel-exit')?.addEventListener('click', () => this.close());
    this.mountEl.querySelector('#btn-confirm-exit')?.addEventListener('click', () => {
      this.close();
      onConfirm();
    });
  }

  /**
   * Interactive modal shown when a real player stops playing / leaves the game
   * Gives remaining players choice: continue with bot replacement or stop game
   */
  public showPlayerLeftDecisionModal(options: {
    playerName: string;
    role: string;
    onContinue: () => void;
    onStop: () => void;
  }): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card modal-player-left" style="max-width: 440px; text-align: center; border: 2px solid rgba(245, 158, 11, 0.7); box-shadow: 0 16px 36px rgba(0, 0, 0, 0.85); background: radial-gradient(circle at 50% 50%, rgba(15, 23, 42, 0.98) 0%, rgba(2, 6, 23, 0.99) 100%); padding: 24px;">
          <div class="modal-header" style="justify-content: center; border-bottom: none; padding-bottom: 0;">
            <div style="font-size: 3rem; margin: 4px 0 8px;">⚠️</div>
          </div>
          <div class="modal-body" style="padding-top: 0;">
            <h3 style="color: #fbbf24; font-size: 1.35rem; font-weight: 800; margin-bottom: 10px;">Player Left Table</h3>
            <p style="color: #f1f5f9; font-size: 1rem; line-height: 1.5; margin-bottom: 12px;">
              <strong>${options.playerName}</strong> (${options.role}) has left the game.
            </p>
            <p style="color: #cbd5e1; font-size: 0.92rem; line-height: 1.4; margin-bottom: 24px;">
              Would you like to continue playing with an <strong>automated replacement</strong> or <strong>stop the game</strong>?
            </p>
            <div style="display: flex; gap: 12px; justify-content: center; flex-wrap: wrap;">
              <button class="btn btn-primary" id="btn-player-left-continue" type="button" style="background: linear-gradient(135deg, #22c55e 0%, #16a34a 100%); color: white; padding: 11px 22px; border-radius: 9999px; font-weight: 700; border: none; box-shadow: 0 4px 14px rgba(34, 197, 94, 0.45); cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                <span>⚡ Continue Match</span>
              </button>
              <button class="btn btn-danger" id="btn-player-left-stop" type="button" style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); color: white; padding: 11px 22px; border-radius: 9999px; font-weight: 700; border: none; box-shadow: 0 4px 14px rgba(239, 68, 68, 0.45); cursor: pointer; display: inline-flex; align-items: center; gap: 6px;">
                <span>🛑 Stop Game</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.mountEl.querySelector('#btn-player-left-continue')?.addEventListener('click', () => {
      this.close();
      options.onContinue();
    });
    this.mountEl.querySelector('#btn-player-left-stop')?.addEventListener('click', () => {
      this.close();
      options.onStop();
    });
  }

  /**
   * Prominent Bidding Concluded Modal Page
   * Displays the outcome of the bidding phase in a dedicated modal overlay page
   * keeping the table felt clean and uncluttered.
   */
  public showBiddingConcludedModal(
    state: GameState,
    mySeat: PlayerSeat,
    onProceed: () => void,
    onChooseTrump?: () => void
  ): void {
    if (this.activeTimer) {
      clearInterval(this.activeTimer);
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }

    const highestBidder = state.highestBidderSeat !== undefined ? state.players[state.highestBidderSeat] : state.players[state.currentTurnSeat];
    const isLeaderUs = highestBidder && (highestBidder.seat === 0 || highestBidder.seat === 2);
    const isMe = highestBidder && highestBidder.seat === mySeat;
    const leaderDisplayName = highestBidder
      ? (isMe ? 'You' : highestBidder.name)
      : 'None';

    const heartStakes = state.roundMultiplier === 4 ? 4 : (state.roundMultiplier === 2 ? 2 : 1);
    const stakeLabel = heartStakes === 4
      ? '4 ❤️ Red Hearts (Double of Double 4×)'
      : (heartStakes === 2 ? '2 ❤️ Red Hearts (Double 2×)' : '1 ❤️ Red Heart (Normal 1×)');

    this.mountEl.innerHTML = `
      <div class="modal-backdrop modal-bidding-concluded-backdrop" role="dialog" aria-modal="true" aria-label="Bidding Concluded">
        <div class="modal-card modal-bidding-concluded" style="max-width: 480px; width: 92%;">
          <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 12px;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <span style="font-size: 1.6rem; line-height: 1;">🏆</span>
              <div>
                <span style="font-size: 0.72rem; font-weight: 800; color: #fbbf24; text-transform: uppercase; letter-spacing: 0.8px;">Round ${state.roundNumber} Outcome</span>
                <h3 style="margin: 0; font-size: 1.25rem; font-weight: 900; color: #ffffff;">BIDDING CONCLUDED</h3>
              </div>
            </div>
            <button class="modal-close-btn" id="btn-close-concluded-modal" aria-label="Close" type="button">✕</button>
          </div>

          <div class="modal-body" style="padding: 16px 0; max-height: 70vh; overflow-y: auto;">
            <!-- Winner Banner -->
            <div class="recap-winner-card ${isLeaderUs ? 'team-us' : 'team-them'}" style="background: ${isLeaderUs ? 'rgba(251, 191, 36, 0.14)' : 'rgba(239, 68, 68, 0.14)'}; border: 1.5px solid ${isLeaderUs ? '#fbbf24' : '#f87171'}; border-radius: 14px; padding: 14px 16px; margin-bottom: 14px; display: flex; align-items: center; gap: 14px;">
              <span style="font-size: 2.4rem; flex-shrink: 0;">${highestBidder ? highestBidder.avatar : '🎯'}</span>
              <div style="flex: 1;">
                <div style="font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.5px; color: ${isLeaderUs ? '#fbbf24' : '#f87171'}; font-weight: 800;">
                  ${isMe ? 'You Won the Bidding!' : `${leaderDisplayName} Won the Bid`}
                </div>
                <div style="font-size: 1.2rem; font-weight: 900; color: #fff; margin-top: 2px;">
                  Winning Bid: ${state.currentHighestBid} pts
                </div>
                <div style="font-size: 0.82rem; color: #cbd5e1; margin-top: 3px;">
                  ${isLeaderUs ? '🛡️ Team Us (S+N)' : '⚔️ Opponent Team (E+W)'} needs <strong>${state.currentHighestBid} of 28 pts</strong> • <strong>${stakeLabel}</strong>
                </div>
              </div>
              <div class="review-bid-badge" style="font-size: 1rem; font-weight: 900; background: #fbbf24; color: #0f172a; padding: 6px 12px; border-radius: 8px; white-space: nowrap;">
                ${heartStakes}× (${state.currentHighestBid})
              </div>
            </div>

            <!-- Chronological Bidding Log -->
            <div class="recap-log-section">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; padding: 0 4px;">
                <span style="font-size: 0.82rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; color: #94a3b8;">
                  Round Bidding History (${state.bidsHistory.length} action${state.bidsHistory.length !== 1 ? 's' : ''})
                </span>
                <span style="font-size: 0.78rem; color: #64748b;">Chronological</span>
              </div>

              ${state.bidsHistory.length === 0 ? `
                <div style="text-align: center; padding: 18px 12px; color: #64748b; font-size: 0.9rem; background: rgba(0,0,0,0.2); border-radius: 12px;">
                  No bids recorded for this round.
                </div>
              ` : `
                <div class="recap-history-items-container" style="display: flex; flex-direction: column; gap: 8px;">
                  ${state.bidsHistory.map((b, idx) => {
                    const p = state.players[b.playerIndex];
                    const isUs = b.playerIndex === 0 || b.playerIndex === 2;
                    const isPMe = b.playerIndex === mySeat;
                    const isWinner = highestBidder && b.playerIndex === highestBidder.seat && b.amount === state.currentHighestBid && !b.isPass;
                    const pName = isPMe ? 'You' : p.name;

                    return `
                      <div class="recap-log-row" style="display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; border-radius: 10px; background: ${isWinner ? (isUs ? 'rgba(251, 191, 36, 0.18)' : 'rgba(239, 68, 68, 0.18)') : 'rgba(255, 255, 255, 0.05)'}; border: 1px solid ${isWinner ? (isUs ? 'rgba(251, 191, 36, 0.45)' : 'rgba(239, 68, 68, 0.45)') : 'rgba(255, 255, 255, 0.08)'};">
                        <div style="display: flex; align-items: center; gap: 10px;">
                          <span style="font-size: 0.75rem; font-weight: 700; color: #64748b; min-width: 20px;">#${idx + 1}</span>
                          <span style="font-size: 1.3rem;">${p.avatar}</span>
                          <div>
                            <div style="font-size: 0.92rem; font-weight: 800; color: #f8fafc;">
                              ${pName} ${isWinner ? '🏆' : ''}
                            </div>
                            <div style="font-size: 0.74rem; color: ${isUs ? '#fbbf24' : '#f87171'};">
                              ${isUs ? '🛡️ Team Us' : '⚔️ Opponent'}
                            </div>
                          </div>
                        </div>

                        <div style="display: flex; align-items: center; gap: 6px;">
                          ${b.isPass ? `
                            <span style="display: inline-block; padding: 4px 10px; border-radius: 6px; background: rgba(71, 85, 105, 0.35); border: 1px solid rgba(148, 163, 184, 0.25); color: #cbd5e1; font-weight: 700; font-size: 0.84rem;">
                              Passed
                            </span>
                          ` : `
                            <span style="display: inline-block; padding: 4px 12px; border-radius: 6px; background: ${isUs ? 'rgba(251, 191, 36, 0.25)' : 'rgba(239, 68, 68, 0.25)'}; border: 1px solid ${isUs ? '#fbbf24' : '#ef4444'}; color: #fff; font-weight: 900; font-size: 0.95rem;">
                              ${b.amount} pts
                            </span>
                          `}
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              `}
            </div>
          </div>

          <!-- Modal Footer Actions -->
          <div class="modal-footer" style="padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; flex-direction: column; gap: 8px; align-items: center; width: 100%;">
            ${isMe ? `
              <button class="btn btn-primary btn-modal-choose-trump" id="btn-concluded-proceed" type="button" style="width: 100%; min-height: 48px; font-weight: 800; font-size: 1.05rem; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); border: 1.5px solid #fde68a; border-radius: 12px; box-shadow: 0 4px 16px rgba(245, 158, 11, 0.4); cursor: pointer;">
                👑 Okay - Choose Trump
              </button>
              <div style="font-size: 0.8rem; color: #94a3b8; text-align: center;">
                Tap Okay to choose your secret trump suit from your 4 dealt cards.
              </div>
            ` : `
              <button class="btn btn-primary btn-modal-okay" id="btn-concluded-proceed" type="button" style="width: 100%; min-height: 48px; font-weight: 800; font-size: 1.05rem; background: linear-gradient(135deg, #22c55e 0%, #16a34a 100%); border: 1.5px solid #86efac; border-radius: 12px; box-shadow: 0 4px 16px rgba(22, 163, 74, 0.4); cursor: pointer;">
                ✓ Okay
              </button>
              <div style="font-size: 0.82rem; color: #94a3b8; text-align: center;">
                Tap Okay when you are ready to proceed with trump selection &amp; trick play.
              </div>
            `}
          </div>
        </div>
      </div>
    `;

    const dismissAndClose = () => {
      this.close();
    };

    this.mountEl.querySelector('#btn-close-concluded-modal')?.addEventListener('click', dismissAndClose);

    const backdrop = this.mountEl.querySelector('.modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) dismissAndClose();
      });
    }

    const proceedBtn = this.mountEl.querySelector('#btn-concluded-proceed');
    if (proceedBtn) {
      const handleProceedClick = (e: Event) => {
        e.preventDefault();
        this.close();
        if (isMe) {
          if (onChooseTrump) onChooseTrump();
          else onProceed();
        } else {
          onProceed();
        }
      };
      proceedBtn.addEventListener('click', handleProceedClick);
      proceedBtn.addEventListener('touchend', handleProceedClick);
    }
  }

  /**
   * Previous Trick History Modal:
   * Non-disruptive review of all completed tricks in the current round, showing:
   * - Which card each player played
   * - The player's name & avatar next to their card
   * - The order in which the cards were played (1st to 4th)
   * - Who won the trick and points earned
   * - Full navigation to review earlier tricks in the round
   */
  public showPreviousTrickModal(state: GameState, initialTrickIndex?: number): void {
    const completedTricks = state.completedTricks || [];
    if (completedTricks.length === 0) {
      this.mountEl.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card modal-trick-history">
            <div class="modal-header">
              <h3>
                <span>🃏</span>
                <span>Previous Trick History</span>
              </h3>
              <button class="modal-close-btn" id="btn-close-modal" aria-label="Close">✕</button>
            </div>
            <div class="modal-body" style="text-align: center; padding: 36px 20px;">
              <div style="font-size: 2.6rem; margin-bottom: 12px;">🎴</div>
              <h4 style="color: #fbbf24; font-size: 1.15rem; margin-bottom: 8px;">No Completed Tricks Yet</h4>
              <p style="color: #94a3b8; font-size: 0.92rem; line-height: 1.5; max-width: 360px; margin: 0 auto;">
                Previous trick cards and winner information will appear here once the first trick is played in Round ${state.roundNumber}.
              </p>
            </div>
            <div class="modal-footer">
              <button class="btn btn-primary" id="btn-action-close" type="button">Back to Game</button>
            </div>
          </div>
        </div>
      `;

      const dismiss = () => this.close();
      this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
      this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
      const backdrop = this.mountEl.querySelector('.modal-backdrop');
      if (backdrop) {
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) dismiss();
        });
      }
      return;
    }

    let currentIndex = initialTrickIndex !== undefined
      ? Math.max(0, Math.min(completedTricks.length - 1, initialTrickIndex))
      : completedTricks.length - 1;

    const renderCurrentTrick = () => {
      const currentTrick = completedTricks[currentIndex];
      const winnerSeat = currentTrick.winnerSeat;
      const winnerPlayer = winnerSeat !== undefined ? state.players[winnerSeat] : null;
      const winnerTeamId = winnerSeat !== undefined ? getTeamForSeat(winnerSeat) : null;
      const leadPlayer = state.players[currentTrick.leadSeat];

      this.mountEl.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card modal-trick-history">
            <div class="modal-header">
              <h3>
                <span>🃏</span>
                <span>Previous Trick History</span>
              </h3>
              <div style="display: flex; align-items: center; gap: 8px;">
                <span class="modal-badge gold">Round ${state.roundNumber}</span>
                <button class="modal-close-btn" id="btn-close-modal" aria-label="Close">✕</button>
              </div>
            </div>

            <div class="modal-body">
              <!-- Trick Switcher Navigation -->
              <div class="trick-history-nav">
                <button class="btn-trick-nav-arrow" id="btn-trick-prev" ${currentIndex === 0 ? 'disabled' : ''} type="button" aria-label="Previous trick">◀</button>
                <div class="trick-history-pills" id="trick-history-pills-list">
                  ${completedTricks.map((t, idx) => `
                    <button class="btn-trick-pill ${idx === currentIndex ? 'active' : ''}" data-trick-idx="${idx}" type="button">
                      <span>Trick ${t.trickNumber}</span>
                      ${t.points > 0 ? `<span class="pill-pts-badge">${t.points}p</span>` : ''}
                    </button>
                  `).join('')}
                </div>
                <button class="btn-trick-nav-arrow" id="btn-trick-next" ${currentIndex === completedTricks.length - 1 ? 'disabled' : ''} type="button" aria-label="Next trick">▶</button>
              </div>

              <!-- Trick Summary Card -->
              <div class="trick-history-summary-box">
                <div class="trick-summary-left">
                  <div class="trick-summary-title">
                    <span class="trick-flag-icon">🏆</span>
                    <span>Trick #${currentTrick.trickNumber} Won by:</span>
                    <strong class="winner-name-gold">${winnerPlayer ? `${winnerPlayer.avatar} ${winnerPlayer.name}` : 'Unknown'}</strong>
                    ${winnerTeamId !== null ? `
                      <span class="trick-team-tag ${winnerTeamId === 0 ? 'us' : 'them'}">
                        ${winnerTeamId === 0 ? '🛡️ Team Us' : '⚔️ Team Them'}
                      </span>
                    ` : ''}
                  </div>
                  <div class="trick-summary-lead">
                    Lead: <strong>${leadPlayer ? `${leadPlayer.avatar} ${leadPlayer.name}` : 'Player'}</strong> ${currentTrick.leadSuit ? `(${SUIT_SYMBOLS[currentTrick.leadSuit]} ${currentTrick.leadSuit})` : ''}
                  </div>
                </div>
                <div class="trick-summary-pts">
                  <span class="pts-big">+${currentTrick.points}</span>
                  <span class="pts-label">${currentTrick.points === 1 ? 'POINT' : 'POINTS'}</span>
                </div>
              </div>

              <!-- 4 Played Cards In Exact Play Order -->
              <div class="trick-order-heading">Cards Played in Order (1st to 4th):</div>
              <div class="trick-cards-order-grid">
                ${currentTrick.cards.map((pc, idx) => {
                  const p = state.players[pc.seat];
                  const isWinner = pc.seat === currentTrick.winnerSeat;
                  const isLead = idx === 0;
                  const pTeam = getTeamForSeat(pc.seat);
                  return `
                    <div class="trick-card-order-col ${isWinner ? 'is-winner-card' : ''}">
                      <div class="trick-play-order-badge ${isLead ? 'is-lead' : ''}">
                        ${isLead ? '★ #1 (Lead)' : `#${idx + 1}`}
                      </div>

                      <div class="trick-history-card-thumb">
                        ${renderCardHTML(pc.card, { isPlayable: false })}
                        ${isWinner ? '<div class="winner-crown-tag">👑 WINNER</div>' : ''}
                      </div>

                      <div class="trick-player-info-card ${pTeam === 0 ? 'team-us' : 'team-them'}">
                        <span class="trick-player-avatar">${p?.avatar || '👤'}</span>
                        <div class="trick-player-name-col">
                          <span class="trick-player-name">${p?.name || 'Player'}</span>
                          <span class="trick-player-seat">${SEAT_NAMES[pc.seat] || ''}</span>
                        </div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>

            <div class="modal-footer">
              <span class="trick-history-counter">Trick ${currentIndex + 1} of ${completedTricks.length} (Round ${state.roundNumber})</span>
              <button class="btn btn-primary" id="btn-action-close" type="button">Back to Game</button>
            </div>
          </div>
        </div>
      `;

      // Event handlers
      const dismiss = () => this.close();
      this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
      this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
      const backdrop = this.mountEl.querySelector('.modal-backdrop');
      if (backdrop) {
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) dismiss();
        });
      }

      const btnPrev = this.mountEl.querySelector('#btn-trick-prev');
      if (btnPrev) {
        btnPrev.addEventListener('click', () => {
          if (currentIndex > 0) {
            currentIndex--;
            renderCurrentTrick();
          }
        });
      }

      const btnNext = this.mountEl.querySelector('#btn-trick-next');
      if (btnNext) {
        btnNext.addEventListener('click', () => {
          if (currentIndex < completedTricks.length - 1) {
            currentIndex++;
            renderCurrentTrick();
          }
        });
      }

      this.mountEl.querySelectorAll('.btn-trick-pill').forEach(pill => {
        pill.addEventListener('click', () => {
          const idx = parseInt(pill.getAttribute('data-trick-idx') || '0', 10);
          if (idx >= 0 && idx < completedTricks.length) {
            currentIndex = idx;
            renderCurrentTrick();
          }
        });
      });
    };

    renderCurrentTrick();
  }

  /**
   * Premium Game Settings Modal: Table Themes, Animation Speed, Hints, Sound FX & Music
   */
  public showSettingsModal(opts: {
    theme: string;
    animSpeed: 'slow' | 'normal' | 'fast' | 'off';
    announcementMode?: 'minimal' | 'detailed';
    hintsEnabled?: boolean;
    soundMuted: boolean;
    musicEnabled: boolean;
    onThemeChange: (theme: string) => void;
    onAnimSpeedChange: (speed: 'slow' | 'normal' | 'fast' | 'off') => void;
    onAnnouncementModeChange?: (mode: 'minimal' | 'detailed') => void;
    onHintsToggle?: (enabled: boolean) => void;
    onSoundToggle: () => boolean;
    onMusicToggle: () => boolean;
  }): void {
    let curTheme = opts.theme || 'classic';
    let curSpeed = opts.animSpeed || 'normal';
    let curAnnMode: 'minimal' | 'detailed' = opts.announcementMode || 'minimal';
    let curMuted = opts.soundMuted;
    let curMusic = opts.musicEnabled;

    const render = () => {
      this.mountEl.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card" style="max-width: 480px; max-height: 90dvh; display: flex; flex-direction: column;">
            <div class="modal-header" style="flex-shrink: 0;">
              <h3>⚙️ Table Settings</h3>
              <button class="modal-close-btn" id="btn-close-modal" type="button" aria-label="Close">✕</button>
            </div>
            <div class="modal-body" style="overflow-y: auto; flex: 1 1 auto; min-height: 0; padding-bottom: 12px;">
              <div class="settings-grid-group">
                <div class="settings-option-row">
                  <span class="settings-option-label">🎨 Felt Table Theme</span>
                  <div class="settings-pill-choices">
                    <button type="button" class="settings-choice-btn ${curTheme === 'classic' ? 'active' : ''}" data-set-theme="classic">🍀 Classic Green</button>
                    <button type="button" class="settings-choice-btn ${curTheme === 'royal-gold' ? 'active' : ''}" data-set-theme="royal-gold">👑 Royal Green &amp; Gold</button>
                    <button type="button" class="settings-choice-btn ${curTheme === 'modern-blue' ? 'active' : ''}" data-set-theme="modern-blue">🌊 Modern Blue</button>
                  </div>
                </div>

                <div class="settings-option-row">
                  <span class="settings-option-label">✨ Card Animation Speed</span>
                  <div class="settings-pill-choices">
                    <button type="button" class="settings-choice-btn ${curSpeed === 'slow' ? 'active' : ''}" data-set-speed="slow">🐢 Slow</button>
                    <button type="button" class="settings-choice-btn ${curSpeed === 'normal' ? 'active' : ''}" data-set-speed="normal">🃏 Normal</button>
                    <button type="button" class="settings-choice-btn ${curSpeed === 'fast' ? 'active' : ''}" data-set-speed="fast">⚡ Fast</button>
                    <button type="button" class="settings-choice-btn ${curSpeed === 'off' ? 'active' : ''}" data-set-speed="off">🚫 Off</button>
                  </div>
                </div>

                <div class="settings-option-row">
                  <span class="settings-option-label">💬 Gameplay Announcements</span>
                  <div class="settings-pill-choices">
                    <button type="button" class="settings-choice-btn ${curAnnMode === 'minimal' ? 'active' : ''}" data-set-announcements="minimal">🔇 Minimal (Default)</button>
                    <button type="button" class="settings-choice-btn ${curAnnMode === 'detailed' ? 'active' : ''}" data-set-announcements="detailed">💬 Detailed</button>
                  </div>
                  <span class="settings-option-hint" style="display:block; margin-top:6px; font-size:0.78rem; color:#94a3b8; line-height:1.35;">
                    ${curAnnMode === 'minimal'
                      ? 'Hides repeated turn &amp; hand-winner announcements. Keeps scores, highlights &amp; essential alerts.'
                      : 'Shows whose turn is next, who won each hand, and detailed gameplay updates.'}
                  </span>
                </div>

                <div class="settings-option-row">
                  <span class="settings-option-label">🔊 Audio &amp; Ambient Music</span>
                  <div class="settings-pill-choices">
                    <button type="button" class="settings-choice-btn ${!curMuted ? 'active' : ''}" id="btn-toggle-sfx">${curMuted ? '🔇 SFX Muted' : '🔊 SFX On'}</button>
                    <button type="button" class="settings-choice-btn ${curMusic && !curMuted ? 'active' : ''}" id="btn-toggle-music">${curMusic ? '🎵 Music On' : '🎵 Music Off'}</button>
                  </div>
                </div>

                <div class="settings-option-row">
                  <span class="settings-option-label">📜 Legal &amp; Privacy</span>
                  <div class="settings-pill-choices">
                    <a class="settings-choice-btn" href="${getPublicOrigin()}/privacy" target="_blank" rel="noopener noreferrer" style="text-decoration: none;">🔒 Privacy Policy</a>
                    <a class="settings-choice-btn" href="${getPublicOrigin()}/terms" target="_blank" rel="noopener noreferrer" style="text-decoration: none;">📄 Terms of Service</a>
                  </div>
                </div>
              </div>
            </div>
            <div class="modal-footer" style="flex-shrink: 0;">
              <button class="btn btn-primary" id="btn-action-close" type="button">Close</button>
            </div>
          </div>
        </div>
      `;

      const dismiss = () => this.close();
      this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
      this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
      const backdrop = this.mountEl.querySelector('.modal-backdrop');
      backdrop?.addEventListener('click', (e) => { if (e.target === backdrop) dismiss(); });

      this.mountEl.querySelectorAll('[data-set-theme]').forEach(btn => {
        btn.addEventListener('click', () => {
          curTheme = btn.getAttribute('data-set-theme') || 'classic';
          opts.onThemeChange(curTheme);
          render();
        });
      });

      this.mountEl.querySelectorAll('[data-set-speed]').forEach(btn => {
        btn.addEventListener('click', () => {
          curSpeed = (btn.getAttribute('data-set-speed') as any) || 'normal';
          opts.onAnimSpeedChange(curSpeed);
          render();
        });
      });

      this.mountEl.querySelectorAll('[data-set-announcements]').forEach(btn => {
        btn.addEventListener('click', () => {
          curAnnMode = btn.getAttribute('data-set-announcements') === 'detailed' ? 'detailed' : 'minimal';
          opts.onAnnouncementModeChange?.(curAnnMode);
          render();
        });
      });

      this.mountEl.querySelector('#btn-toggle-sfx')?.addEventListener('click', () => {
        curMuted = opts.onSoundToggle();
        render();
      });

      this.mountEl.querySelector('#btn-toggle-music')?.addEventListener('click', () => {
        curMusic = opts.onMusicToggle();
        render();
      });
    };

    render();
  }

  /**
   * Player Profile, Win/Loss Statistics, Streaks, Achievements & Recent Opponents Modal
   */
  public showProfileModal(profile: PlayerStatsRecord, onInviteRoom?: () => void): void {
    const winRate = profile.gamesPlayed > 0 ? Math.round((profile.gamesWon / profile.gamesPlayed) * 100) : 0;
    const rankTitle = profile.gamesWon >= 20 ? 'Grandmaster of 28' : (profile.gamesWon >= 10 ? 'Trump Tactician' : (profile.gamesWon >= 3 ? 'Club Regular' : 'Rising Challenger'));

    const allAchievements = [
      { id: 'first_win', icon: '🏆', title: 'First Victory', desc: 'Win your first full 28 match' },
      { id: 'round_veteran', icon: '🃏', title: 'Round Veteran', desc: 'Win 5 rounds total' },
      { id: 'high_bidder', icon: '🔥', title: 'Bid Master (20+)', desc: 'Win a 20+ point bid' },
      { id: 'perfect_28', icon: '💎', title: 'Perfect 28', desc: 'Win a maximum 28-point bid' },
      { id: 'hot_streak_3', icon: '⚡', title: 'Hot Streak (3)', desc: 'Win 3 matches in a row' },
      { id: 'trick_collector', icon: '🎯', title: 'Trick Collector', desc: 'Capture 25 tricks' },
      { id: 'hard_ai_slayer', icon: '🧠', title: 'Hard Match Slayer', desc: 'Defeat a Hard difficulty match' },
      { id: 'tournament_champ', icon: '👑', title: 'Cup Champion', desc: 'Win the 3-match Tournament Cup' },
    ];

    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card" style="max-width: 540px;">
          <div class="modal-header">
            <h3>${escapeHtml(profile.avatar)} ${escapeHtml(profile.name)}</h3>
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="modal-badge gold">${rankTitle}</span>
              <button class="modal-close-btn" id="btn-close-modal" type="button" aria-label="Close">✕</button>
            </div>
          </div>
          <div class="modal-body" style="max-height: 70vh; overflow-y: auto;">
            <div class="profile-stats-grid">
              <div class="profile-stat-card"><span class="profile-stat-val">${profile.gamesWon}W - ${profile.gamesLost}L</span><span class="profile-stat-lbl">Record (${winRate}%)</span></div>
              <div class="profile-stat-card"><span class="profile-stat-val">🔥 ${profile.currentStreak}</span><span class="profile-stat-lbl">Streak (Best ${profile.bestStreak})</span></div>
              <div class="profile-stat-card"><span class="profile-stat-val">🪙 ${profile.coins.toLocaleString()}</span><span class="profile-stat-lbl">Coins • ${profile.points} pts</span></div>
              <div class="profile-stat-card"><span class="profile-stat-val">${profile.roundsWon}</span><span class="profile-stat-lbl">Rounds Won</span></div>
              <div class="profile-stat-card"><span class="profile-stat-val">${profile.highestBidWon || '—'}</span><span class="profile-stat-lbl">Highest Bid Won</span></div>
              <div class="profile-stat-card"><span class="profile-stat-val">👑 ${profile.tournamentsWon}</span><span class="profile-stat-lbl">Cups Won</span></div>
            </div>

            <h4 style="color:#fbbf24; margin: 10px 0 8px; font-size: 0.9rem;">🏅 Achievements (${profile.achievements.length}/${allAchievements.length})</h4>
            <div class="achievements-grid">
              ${allAchievements.map(a => {
                const unlocked = profile.achievements.includes(a.id);
                return `
                  <div class="achievement-tile ${unlocked ? 'unlocked' : ''}">
                    <span style="font-size:1.35rem;">${unlocked ? a.icon : '🔒'}</span>
                    <div>
                      <div style="font-weight:800; font-size:0.8rem; color:#fff;">${a.title}</div>
                      <div style="font-size:0.7rem; color:#94a3b8;">${a.desc}</div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            ${profile.recentOpponents && profile.recentOpponents.length > 0 ? `
              <h4 style="color:#38bdf8; margin: 14px 0 8px; font-size: 0.9rem;">🤝 Recent Opponents</h4>
              <div style="display:flex; flex-wrap:wrap; gap:6px;">
                ${profile.recentOpponents.slice(0, 6).map(o => `
                  <span style="background:rgba(30,41,59,0.8); border:1px solid rgba(255,255,255,0.14); border-radius:999px; padding:4px 10px; font-size:0.78rem;">${escapeHtml(o.avatar)} ${escapeHtml(o.name)}</span>
                `).join('')}
              </div>
            ` : ''}
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" id="btn-action-close" type="button">Close</button>
          </div>
        </div>
      </div>
    `;

    const dismiss = () => this.close();
    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
    this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
    this.mountEl.querySelector('#btn-profile-invite')?.addEventListener('click', () => {
      this.close();
      onInviteRoom?.();
    });
    const backdrop = this.mountEl.querySelector('.modal-backdrop');
    backdrop?.addEventListener('click', (e) => { if (e.target === backdrop) dismiss(); });
  }

  /**
   * 7-Day Daily Rewards Calendar Modal
   */
  public showDailyRewardsModal(
    profile: PlayerStatsRecord,
    onClaim: () => Promise<{ alreadyClaimed: boolean; rewardCoins: number; day: number; profile: PlayerStatsRecord }>
  ): void {
    const schedule = [100, 150, 200, 300, 400, 500, 1000];
    const today = new Date().toISOString().slice(0, 10);
    let claimedToday = profile.lastDailyClaimDate === today;
    let currentDay = profile.dailyRewardDay || 0;
    let statusMsg = claimedToday ? '✅ Today’s reward already claimed! Come back tomorrow.' : 'Tap Claim to collect today’s bonus coins!';

    const render = () => {
      const nextDay = claimedToday ? currentDay : ((currentDay % 7) + 1);
      this.mountEl.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card" style="max-width: 480px;">
            <div class="modal-header">
              <h3>🎁 Daily Rewards</h3>
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="modal-badge gold">Day ${nextDay} / 7</span>
                <button class="modal-close-btn" id="btn-close-modal" type="button" aria-label="Close">✕</button>
              </div>
            </div>
            <div class="modal-body">
              <div class="daily-days-grid">
                ${schedule.map((coins, i) => {
                  const dayNum = i + 1;
                  const isClaimed = dayNum <= currentDay && (claimedToday || dayNum <= currentDay);
                  const isToday = !claimedToday && dayNum === nextDay;
                  return `
                    <div class="daily-day-card ${isClaimed ? 'claimed' : ''} ${isToday ? 'today' : ''}">
                      <div style="font-weight:800; color:#94a3b8;">Day ${dayNum}</div>
                      <div style="font-size:1.15rem; margin:4px 0;">${dayNum === 7 ? '👑' : '🪙'}</div>
                      <div style="font-weight:900; color:#fbbf24;">+${coins}</div>
                    </div>
                  `;
                }).join('')}
              </div>
              <p style="text-align:center; font-size:0.86rem; color:#e2e8f0; margin:0;">${statusMsg}</p>
            </div>
            <div class="modal-footer">
              <button class="btn btn-secondary" id="btn-action-close" type="button">Close</button>
              ${!claimedToday ? '<button class="btn btn-primary" id="btn-claim-daily" type="button">🎁 Claim Today’s Reward</button>' : ''}
            </div>
          </div>
        </div>
      `;

      const dismiss = () => this.close();
      this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
      this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
      const backdrop = this.mountEl.querySelector('.modal-backdrop');
      backdrop?.addEventListener('click', (e) => { if (e.target === backdrop) dismiss(); });

      this.mountEl.querySelector('#btn-claim-daily')?.addEventListener('click', async () => {
        const res = await onClaim();
        claimedToday = true;
        currentDay = res.day;
        statusMsg = res.alreadyClaimed
          ? '✅ Already claimed today!'
          : `🎉 Claimed +${res.rewardCoins} Coins! Balance: ${res.profile.coins.toLocaleString()}`;
        render();
      });
    };

    render();
  }

  /**
   * Global Leaderboard Modal
   */
  public showLeaderboardModal(entries: any[], myPlayerId: string): void {
    this.mountEl.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card" style="max-width: 520px;">
          <div class="modal-header">
            <h3>🏆 Global Leaderboard</h3>
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="modal-badge gold">Top 28 Players</span>
              <button class="modal-close-btn" id="btn-close-modal" type="button" aria-label="Close">✕</button>
            </div>
          </div>
          <div class="modal-body" style="max-height: 68vh; overflow-y: auto;">
            <table class="leaderboard-table">
              <thead>
                <tr><th>#</th><th>Player</th><th>Wins</th><th>Win %</th><th>Points</th></tr>
              </thead>
              <tbody>
                ${entries.map(e => {
                  const isMe = e.playerId === myPlayerId;
                  const medal = e.rank === 1 ? '🥇' : (e.rank === 2 ? '🥈' : (e.rank === 3 ? '🥉' : `#${e.rank}`));
                  return `
                    <tr class="${isMe ? 'is-me-row' : ''}">
                      <td>${medal}</td>
                      <td>${escapeHtml(e.avatar || '🃏')} ${escapeHtml(e.name)}${isMe ? ' (You)' : ''}</td>
                      <td>${e.gamesWon}</td>
                      <td>${e.winRate}</td>
                      <td style="color:#fbbf24; font-weight:800;">${e.points}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" id="btn-action-close" type="button">Close</button>
          </div>
        </div>
      </div>
    `;

    const dismiss = () => this.close();
    this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
    this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
    const backdrop = this.mountEl.querySelector('.modal-backdrop');
    backdrop?.addEventListener('click', (e) => { if (e.target === backdrop) dismiss(); });
  }

  /**
   * Interactive 5-Step Beginner Tutorial Modal (with quick quiz + Launch Practice Mode)
   */
  public showInteractiveTutorialModal(onStartPractice?: () => void): void {
    let step = 0;
    let quizAnswer: string | null = null;

    const steps = [
      {
        title: '1. Card Ranking & 28 Points',
        body: `
          <p style="margin-bottom:10px; line-height:1.5;">28 is played by <strong>4 players in 2 teams</strong> (You + North vs. East + West) using 32 cards (7 through Ace).</p>
          <div style="display:grid; grid-template-columns:repeat(2,1fr); gap:8px; margin-bottom:10px;">
            <div class="profile-stat-card"><span class="profile-stat-val">J = 3 pts</span><span class="profile-stat-lbl">Highest Rank!</span></div>
            <div class="profile-stat-card"><span class="profile-stat-val">9 = 2 pts</span><span class="profile-stat-lbl">2nd Highest!</span></div>
            <div class="profile-stat-card"><span class="profile-stat-val">A &amp; 10 = 1 pt</span><span class="profile-stat-lbl">3rd &amp; 4th Rank</span></div>
            <div class="profile-stat-card"><span class="profile-stat-val">K, Q, 8, 7 = 0</span><span class="profile-stat-lbl">Zero-Point Cards</span></div>
          </div>
          <p style="font-size:0.84rem; color:#94a3b8;">Total points in the deck: 4×(3+2+1+1) = <strong>28 points</strong>.</p>
        `
      },
      {
        title: '2. Bidding on Your First 4 Cards',
        body: `
          <p style="margin-bottom:10px; line-height:1.5;">Each player receives <strong>4 cards</strong> first. Players bid between <strong>16 and 28</strong> for how many points their team can win.</p>
          <ul style="padding-left:18px; line-height:1.6; font-size:0.88rem; color:#cbd5e1;">
            <li>Once you <strong>Pass</strong>, you sit out the rest of that round’s auction.</li>
            <li>The highest bidder wins the auction and picks a <strong>Secret Trump Suit</strong> face-down.</li>
            <li>Then the remaining 4 cards are dealt so everyone holds <strong>8 cards</strong>.</li>
          </ul>
        `
      },
      {
        title: '3. Following Suit & Revealing Trump',
        body: `
          <p style="margin-bottom:10px; line-height:1.5;">Players play 1 card per turn across <strong>8 tricks</strong>:</p>
          <ul style="padding-left:18px; line-height:1.6; font-size:0.88rem; color:#cbd5e1;">
            <li><strong>Must Follow Suit:</strong> If you hold the led suit, you must play it.</li>
            <li><strong>Ask for Trump:</strong> If you have <em>no cards</em> of the led suit and Trump is still hidden, tap <strong>🔓 Ask to Reveal Trump</strong>!</li>
            <li>Once revealed, any trump card beats every non-trump card.</li>
          </ul>
        `
      },
      {
        title: '4. Quick Interactive Check',
        body: `
          <p style="margin-bottom:10px; line-height:1.5;"><strong>Spades (♠)</strong> are led and Trump is still hidden. Which card wins this trick: <strong>K♠, A♠, 9♠, or 10♠</strong>?</p>
          <div style="display:flex; gap:8px; justify-content:center; margin:12px 0;">
            ${['K♠', 'A♠', '9♠', '10♠'].map(opt => `
              <button type="button" class="settings-choice-btn ${quizAnswer === opt ? 'active' : ''}" data-quiz="${opt}">${opt}</button>
            `).join('')}
          </div>
          <div id="tutorial-quiz-feedback" style="text-align:center; font-size:0.86rem; min-height:22px; color:#fbbf24;">
            ${quizAnswer === '9♠' ? '✅ Spot on! In 28, ranking is J > 9 > A > 10 > K > Q > 8 > 7, so 9♠ beats A♠!' : (quizAnswer ? '❌ Remember: in 28, Jacks and Nines outrank Aces! Try 9♠.' : 'Tap a card above to test your knowledge!')}
          </div>
        `
      },
      {
        title: '5. Scoring & Winning the Match',
        body: `
          <ul style="padding-left:18px; line-height:1.65; font-size:0.88rem; color:#cbd5e1;">
            <li><strong>Make Your Bid:</strong> Your team earns <strong>+1 Game Point</strong> (bids 16–19), <strong>+2</strong> (bids 20–27), or <strong>+3</strong> (bid 28).</li>
            <li><strong>Fail Your Bid:</strong> Bidding team loses those stakes and defenders gain them!</li>
            <li><strong>First team to +6 Game Points wins the match!</strong></li>
          </ul>
          <p style="margin-top:10px; font-size:0.85rem; color:#6ee7b7;">Tip: Try <strong>Practice Mode</strong> with live Smart Hints turned ON for your first game!</p>
        `
      }
    ];

    const render = () => {
      const s = steps[step];
      this.mountEl.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card" style="max-width: 500px;">
            <div class="modal-header">
              <h3>🎓 ${s.title}</h3>
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="modal-badge gold">Step ${step + 1} / ${steps.length}</span>
                <button class="modal-close-btn" id="btn-close-modal" type="button" aria-label="Close">✕</button>
              </div>
            </div>
            <div class="modal-body">${s.body}</div>
            <div class="modal-footer" style="flex-wrap: wrap; gap: 8px;">
              <button class="btn btn-secondary" id="btn-action-close" type="button">Close</button>
              ${step > 0 ? '<button class="btn btn-secondary" id="btn-tut-prev" type="button">← Back</button>' : ''}
              ${onStartPractice ? '<button class="btn btn-primary" id="btn-tut-lets-start" type="button" style="background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: #0f172a; font-weight: 900;">⚡ I Know, Let’s Start!</button>' : ''}
              ${step < steps.length - 1
                ? '<button class="btn btn-secondary" id="btn-tut-next" type="button">Next →</button>'
                : ''
              }
            </div>
          </div>
        </div>
      `;

      const dismiss = () => this.close();
      this.mountEl.querySelector('#btn-close-modal')?.addEventListener('click', dismiss);
      this.mountEl.querySelector('#btn-action-close')?.addEventListener('click', dismiss);
      const backdrop = this.mountEl.querySelector('.modal-backdrop');
      backdrop?.addEventListener('click', (e) => { if (e.target === backdrop) dismiss(); });
      this.mountEl.querySelector('#btn-tut-prev')?.addEventListener('click', () => { step--; render(); });
      this.mountEl.querySelector('#btn-tut-next')?.addEventListener('click', () => { step++; render(); });
      this.mountEl.querySelector('#btn-tut-lets-start')?.addEventListener('click', () => {
        this.close();
        onStartPractice?.();
      });
      this.mountEl.querySelectorAll('[data-quiz]').forEach(btn => {
        btn.addEventListener('click', () => {
          quizAnswer = btn.getAttribute('data-quiz');
          render();
        });
      });
    };

    render();
  }

  public close(): void {
    if (this.activeTimer) {
      clearInterval(this.activeTimer);
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    this.mountEl.innerHTML = '';
  }
}
