import { Card, Suit } from '../../../shared/types.js';
import { SUIT_SYMBOLS, SUIT_COLORS } from '../../../shared/constants.js';

export function renderCardHTML(card: Card, options: { isPlayable?: boolean; isSelected?: boolean; extraClass?: string; style?: string } = {}): string {
  const symbol = SUIT_SYMBOLS[card.suit];
  const color = SUIT_COLORS[card.suit];
  const isRed = card.suit === 'HEARTS' || card.suit === 'DIAMONDS';

  // Point values in 28: J = 3, 9 = 2, A = 1, 10 = 1, others = 0
  const pointsBadge = card.pointValue > 0
    ? `<div class="card-point-badge points-${card.pointValue}">${card.pointValue} ${card.pointValue === 1 ? 'PT' : 'PTS'}</div>`
    : '';

  const classes = [
    'game-card',
    isRed ? 'card-red' : 'card-black',
    card.pointValue > 0 ? 'has-points' : '',
    options.isPlayable ? 'is-playable' : '',
    options.isSelected ? 'is-selected' : '',
    options.extraClass || ''
  ].filter(Boolean).join(' ');

  const styleAttr = options.style ? ` style="${options.style}"` : '';

  return `
    <div class="${classes}" data-card-id="${card.id}" data-suit="${card.suit}" data-rank="${card.rank}"${styleAttr} role="button" aria-label="${card.rank} of ${card.suit}, ${card.pointValue} points">
      <div class="card-inner">
        <!-- Top Left Corner -->
        <div class="card-corner top-left">
          <span class="card-rank">${card.rank}</span>
          <span class="card-suit" style="color: ${color};">${symbol}</span>
        </div>

        <!-- Center Motif & Single Point Badge -->
        <div class="card-center" style="color: ${color};">
          <span class="center-symbol">${symbol}</span>
          ${pointsBadge}
        </div>

        <!-- Bottom Right Corner (only rendered on 0-point cards to prevent collision with point badges) -->
        ${card.pointValue === 0 ? `
          <div class="card-corner bottom-right">
            <span class="card-rank">${card.rank}</span>
            <span class="card-suit" style="color: ${color};">${symbol}</span>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

export function renderCardBackHTML(label: string = '', extraClass: string = '', style: string = ''): string {
  const styleAttr = style ? ` style="${style}"` : '';
  return `
    <div class="game-card card-back ${extraClass}"${styleAttr}>
      <div class="card-back-pattern">
        <div class="card-back-emblem">28</div>
        ${label ? `<span class="card-back-label">${label}</span>` : ''}
      </div>
    </div>
  `;
}

export function renderTrumpIndicatorHTML(trumpSuit?: Suit, isRevealed: boolean = false, trumpCard?: Card, canReveal: boolean = false): string {
  if (!isRevealed) {
    return `
      <div class="trump-indicator-box concealed ${canReveal ? 'can-reveal' : ''}" title="${canReveal ? 'Click to reveal Trump suit!' : 'Concealed Trump Card (Tap for info)'}">
        <div class="trump-card-preview">
          ${renderCardBackHTML('TRUMP', 'mini-card')}
        </div>
        <div class="trump-text">
          <span class="trump-status-badge ${canReveal ? 'can-reveal' : ''}">${canReveal ? '🔓 TAP REVEAL' : '🔒 CONCEALED'}</span>
          <span class="trump-helper">${canReveal ? 'Ready to Reveal!' : 'Trump Hidden'}</span>
        </div>
      </div>
    `;
  }

  const symbol = trumpSuit ? SUIT_SYMBOLS[trumpSuit] : '?';
  const isRed = trumpSuit === 'HEARTS' || trumpSuit === 'DIAMONDS';
  const displayColor = isRed ? '#f87171' : '#f8fafc';

  // Render the actual revealed trump card
  const cardPreviewHTML = trumpCard
    ? renderCardHTML(trumpCard, { extraClass: 'trump-revealed-thumb' })
    : `
      <div class="game-card trump-revealed-thumb card-${isRed ? 'red' : 'black'}">
        <div class="card-inner" style="justify-content: center; align-items: center; padding: 2px;">
          <span class="card-rank" style="font-size: 0.8rem; line-height: 1; font-weight: 900; color: #0f172a;">TRUMP</span>
          <span class="center-symbol" style="font-size: 1.35rem; color: ${isRed ? '#dc2626' : '#0f172a'};">${symbol}</span>
        </div>
      </div>
    `;

  return `
    <div class="trump-indicator-box revealed" title="Trump is ${trumpSuit || ''}">
      <div class="trump-card-preview">
        ${cardPreviewHTML}
      </div>
      <div class="trump-text">
        <span class="trump-status-badge revealed">🔓 REVEALED</span>
        <span class="trump-suit-name" style="color: ${displayColor};">${symbol} ${trumpSuit || ''}</span>
      </div>
    </div>
  `;
}
