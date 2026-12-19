import { TeamScore, HeartScoreState } from '../../../shared/types.js';
import { MAX_HEARTS_PER_TEAM } from '../../../shared/constants.js';
import { getNormalizedHeartCounts } from '../../../shared/rules.js';

const RED_HEART_SVG = `
  <svg class="prog-icon prog-icon-red-heart" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#ef4444" stroke="#991b1b" stroke-width="1.2" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
    <path fill="#fca5a5" opacity="0.6" d="M7.6 5.2c-1.7 0-3.1 1.25-3.4 3-.05.35.42.55.66.28.62-.72 1.56-1.28 2.74-1.28.45 0 .75-.35.75-.78 0-.44-.3-.72-.75-.72z"/>
  </svg>
`;

const BLACK_HEART_SVG = `
  <svg class="prog-icon prog-icon-black-heart" viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#0f172a" stroke="#334155" stroke-width="1.3" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
    <path fill="#94a3b8" opacity="0.45" d="M7.6 5.2c-1.7 0-3.1 1.25-3.4 3-.05.35.42.55.66.28.62-.72 1.56-1.28 2.74-1.28.45 0 .75-.35.75-.78 0-.44-.3-.72-.75-.72z"/>
  </svg>
`;

export function getNormalizedTeamHearts(team?: Partial<TeamScore>): HeartScoreState {
  return getNormalizedHeartCounts(team);
}

export interface ProgressionStripOptions {
  variant: 'hud' | 'victory' | 'modal';
  roundNumber: number;
  animateRound: boolean;
}

/**
 * Renders a single 6-slot heart block for a team — showing either Red Hearts (when >= 0 red)
 * or Black Hearts (when blackHearts > 0) — and animates 1x, 2x (Double), and 4x (Redouble)
 * heart appearances and disappearances.
 */
export function renderTeamProgressionSlotsHTML(
  team: TeamScore,
  opts: ProgressionStripOptions
): string {
  const { redHearts, blackHearts } = getNormalizedTeamHearts(team);
  const ev = team.lastHeartEvent;
  const isLatestRound = Boolean(ev && ev.roundNumber === opts.roundNumber && opts.roundNumber > 0);
  const activeColor: 'red' | 'black' = blackHearts > 0 ? 'black' : 'red';
  const activeCount = activeColor === 'black' ? blackHearts : redHearts;

  const renderTrack = (color: 'red' | 'black', activeCount: number): string => {
    const svg = color === 'red' ? RED_HEART_SVG : BLACK_HEART_SVG;
    const addedSet = new Set(color === 'red' ? (ev?.addedRedIndices || []) : (ev?.addedBlackIndices || []));
    const removedSet = new Set(color === 'red' ? (ev?.removedRedIndices || []) : (ev?.removedBlackIndices || []));
    const colorLabel = color === 'red' ? 'Red Heart' : 'Black Heart';
    const countBadgeIcon = color === 'red'
      ? `<span class="heart-count-badge-icon red" aria-hidden="true">❤️</span>`
      : `<svg class="heart-count-badge-svg black" viewBox="0 0 24 24" aria-hidden="true"><path fill="#0f172a" stroke="#cbd5e1" stroke-width="2" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`;

    const slotsHtml = Array.from({ length: MAX_HEARTS_PER_TEAM }, (_, idx) => {
      const isFilled = idx < activeCount;
      const isJustAdded = Boolean(opts.animateRound && isLatestRound && addedSet.has(idx));
      const isJustRemoved = Boolean(opts.animateRound && isLatestRound && removedSet.has(idx));
      const isLatestSlot = Boolean(isLatestRound && isFilled && addedSet.has(idx));

      const animClass = isJustAdded
        ? 'is-animating anim-heart-appear'
        : (isJustRemoved ? 'is-animating anim-heart-disappear' : '');
      const latestClass = isLatestSlot ? 'is-latest-slot' : '';
      const slotState = isFilled ? 'filled' : 'empty';
      const label = `${colorLabel} slot ${idx + 1}: ${isFilled ? 'Filled' : 'Empty'}`;

      let content = '';
      if (isFilled) {
        content = svg;
      } else if (isJustRemoved) {
        content = `<span class="prog-empty-pip ${color}" aria-hidden="true"></span><span class="prog-ghost-heart" aria-hidden="true">${svg}</span>`;
      } else {
        content = `<span class="prog-empty-pip ${color}" aria-hidden="true"></span>`;
      }

      return `
        <span
          class="prog-slot-card track-${color} slot-${slotState} ${latestClass} ${animClass}"
          data-slot-index="${idx}"
          data-slot-color="${color}"
          data-slot-state="${slotState}"
          data-team-id="${team.teamId}"
          title="${label}"
          aria-label="${label}"
        >${content}</span>
      `;
    }).join('');

    return `
      <div class="heart-track track-${color}" data-heart-track="${color}" data-team-id="${team.teamId}" data-count="${activeCount}">
        <span class="heart-track-count ${color}" title="${activeCount} of 6 ${colorLabel}s">${countBadgeIcon} <span class="heart-count-num">${activeCount}/6</span></span>
        <div class="heart-slots-row">${slotsHtml}</div>
      </div>
    `;
  };

  const activeLabel = activeColor === 'black'
    ? `${team.name}: ${blackHearts} Black Hearts (max 6)`
    : `${team.name}: ${redHearts} Red Hearts (max 6)`;

  return `
    <div
      class="team-progression-dual team-progression-single variant-${opts.variant}"
      data-team-id="${team.teamId}"
      data-red-hearts="${redHearts}"
      data-black-hearts="${blackHearts}"
      data-active-color="${activeColor}"
      role="group"
      aria-label="${activeLabel}"
    >
      ${renderTrack(activeColor, activeCount)}
    </div>
  `;
}
