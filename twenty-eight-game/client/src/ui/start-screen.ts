import { getPublicOrigin, assetUrl, isCrazyGamesBuild } from '../utils/platform.js';

export interface StartGameOptions {
  playerName: string;
  avatar: string;
  mode: 'SOLO' | 'MULTIPLAYER';
  roomId: string;
  difficulty?: 'easy' | 'medium' | 'hard';
  experienceLevel?: 'beginner' | 'experienced';
  isPracticeMode?: boolean;
  isTournament?: boolean;
  tournamentStage?: 1 | 2 | 3;
  isPublicMatch?: boolean;
  isCreateRoom?: boolean;
}

export type HubAction = 'profile' | 'daily' | 'leaderboard' | 'tutorial' | 'settings';

export class StartScreen {
  private mountEl: HTMLElement;
  private onStart: (options: StartGameOptions) => void;
  private onHubAction?: (action: HubAction) => void;
  private onExperienceChange?: (level: 'beginner' | 'experienced') => void;
  private selectedAvatar: string = '🤠';
  private selectedMode: 'SOLO' | 'MULTIPLAYER' = 'SOLO';
  private selectedDifficulty: 'easy' | 'medium' | 'hard' = 'medium';
  private selectedExperience: 'beginner' | 'experienced' = 'beginner';
  private hostRoomCode: string = '';

  private avatars: string[] = ['🤠', '👑', '🥷', '🦸', '🧙', '🐯', '🦁', '💎', '🦅', '🎯', '🎩', '🦊'];

  constructor(
    mountEl: HTMLElement,
    onStart: (options: StartGameOptions) => void,
    onHubAction?: (action: HubAction) => void,
    onExperienceChange?: (level: 'beginner' | 'experienced') => void
  ) {
    this.mountEl = mountEl;
    this.onStart = onStart;
    this.onHubAction = onHubAction;
    this.onExperienceChange = onExperienceChange;
  }

  private generateFreshRoomCode(excludeCode?: string): string {
    const excluded = (excludeCode || '').trim().toUpperCase();
    let code = '';
    for (let i = 0; i < 12; i++) {
      code = 'RM' + Math.floor(1000 + Math.random() * 9000);
      if (code !== excluded) break;
    }
    return code;
  }

  public render(initialRoomId?: string): void {
    const savedName = typeof localStorage !== 'undefined' ? (localStorage.getItem('28_player_name') || '') : '';
    const savedAvatar = typeof localStorage !== 'undefined' ? (localStorage.getItem('28_player_avatar') || '🤠') : '🤠';
    const savedExp = typeof localStorage !== 'undefined' ? localStorage.getItem('28cards_experience_level') : null;
    const savedDiff = typeof localStorage !== 'undefined' ? localStorage.getItem('28_ai_difficulty') : null;
    this.selectedExperience = savedExp === 'experienced' ? 'experienced' : 'beginner';
    if (savedDiff === 'easy' || savedDiff === 'medium' || savedDiff === 'hard') {
      this.selectedDifficulty = savedDiff;
    }
    if (typeof document !== 'undefined' && document.body) {
      document.body.setAttribute('data-experience', this.selectedExperience);
    }
    if (this.avatars.includes(savedAvatar)) {
      this.selectedAvatar = savedAvatar;
    }

    const defaultRoom = initialRoomId && initialRoomId !== 'SOLO_ROOM' && !initialRoomId.startsWith('solo')
      ? initialRoomId.trim().toUpperCase()
      : '';
    if (defaultRoom) {
      this.selectedMode = 'MULTIPLAYER';
    }
    // Never reuse a pre-filled Join Table code for Create Table
    this.hostRoomCode = this.generateFreshRoomCode(defaultRoom);
    const hostRoomCode = this.hostRoomCode;

    if (typeof document !== 'undefined') {
      document.body.classList.add('landing-no-scroll');
      document.documentElement.classList.add('landing-no-scroll');
    }

    this.mountEl.innerHTML = `
      <div class="landing-page-container start-screen-container" id="start-screen-wrapper">
        <!-- Ambient Background Card Suits Watermark -->
        <div class="landing-ambient-suits" aria-hidden="true">
          <span class="ambient-suit suit-spades">♠</span>
          <span class="ambient-suit suit-hearts">♥</span>
          <span class="ambient-suit suit-clubs">♣</span>
          <span class="ambient-suit suit-diamonds">♦</span>
        </div>

        <div class="landing-card start-screen-card" id="landing-card-element">
          <!-- Game Brand Header -->
          <div class="landing-header start-screen-header">
            <div class="landing-logo-container">
              <img src="${assetUrl('logo.png')}" alt="28 Cards-Gnanamai Logo" class="landing-logo-img start-screen-logo" />
              <div class="landing-logo-glow"></div>
            </div>
            <div class="landing-pill-badge">🃏 Authentic 32-Card Trick Taking</div>
            <div class="landing-game-title start-screen-title" role="heading" aria-level="2">28 Cards-Gnanamai</div>
            <p class="landing-game-subtitle start-screen-subtitle">
              Play solo against smart opponents or challenge friends online in real-time
            </p>
          </div>

          <!-- ========================================================
               STAGE 1: The Question & Choices (NO SCROLL DEFAULT VIEW)
               ======================================================== -->
          <div class="landing-stage-question" id="landing-stage-question" style="${defaultRoom ? 'display: none;' : 'display: block;'}">
            <!-- Core Question Box -->
            <div class="landing-question-box">
              <div class="question-header-row">
                <span class="question-icon">🤔</span>
                <h2 class="landing-question-title" id="landing-question-title">Do you know how to play the game?</h2>
              </div>
              <p class="landing-question-text">
                Twenty-Eight is an authentic partnership card game with bidding, concealed trumps, and 8 tricks.
              </p>

              <!-- Experience Level Selection: Beginner vs Experienced Player -->
              <div class="landing-experience-selector" id="landing-experience-selector" role="radiogroup" aria-label="Select Experience Level">
                <div class="landing-exp-heading">🎓 Select Your Experience Level</div>
                <div class="landing-exp-options">
                  <button
                    type="button"
                    class="landing-exp-option ${this.selectedExperience === 'beginner' ? 'active' : ''}"
                    id="btn-exp-beginner"
                    data-experience-level="beginner"
                    aria-pressed="${this.selectedExperience === 'beginner' ? 'true' : 'false'}"
                  >
                    <div class="landing-exp-option-top">
                      <span class="landing-exp-emoji">🌱</span>
                      <span class="landing-exp-name">Beginner</span>
                    </div>
                    <span class="landing-exp-sub">Hints, tips, instructions &amp; card points</span>
                  </button>
                  <button
                    type="button"
                    class="landing-exp-option ${this.selectedExperience === 'experienced' ? 'active' : ''}"
                    id="btn-exp-experienced"
                    data-experience-level="experienced"
                    aria-pressed="${this.selectedExperience === 'experienced' ? 'true' : 'false'}"
                  >
                    <div class="landing-exp-option-top">
                      <span class="landing-exp-emoji">🏆</span>
                      <span class="landing-exp-name">Experienced Player</span>
                    </div>
                    <span class="landing-exp-sub">Clean cards, no hints or point badges</span>
                  </button>
                </div>
              </div>

              <!-- Two Hero Choice Buttons -->
              <div class="landing-hero-actions-grid">
                <!-- Option 1: Single clear, prominent button replacing "I Know the Rules" & "Skip" -->
                <button
                  type="button"
                  class="landing-action-card btn-know-rules btn-lets-start-hero"
                  id="btn-skip-rules"
                  aria-label="I Know, Let's Start! Close instructions and start the game"
                >
                  <div class="action-card-glow gold"></div>
                  <div class="action-card-icon-box gold">
                    <span class="action-icon">⚡</span>
                  </div>
                  <div class="action-card-content">
                    <div class="action-card-title">I Know, Let’s Start!</div>
                    <div class="action-card-desc">Close intro and jump right into the game</div>
                  </div>
                  <div class="action-card-arrow">➔</div>
                </button>

                <!-- Option 2: Watch How to Play -->
                <button
                  type="button"
                  class="landing-action-card btn-watch-tutorial"
                  id="btn-watch-tutorial"
                  aria-label="Watch How to Play tutorial video"
                >
                  <div class="action-card-glow cyan"></div>
                  <div class="action-card-icon-box cyan">
                    <span class="action-icon">▶</span>
                  </div>
                  <div class="action-card-content">
                    <div class="action-card-title">Watch How to Play</div>
                    <div class="action-card-desc">Watch video guide: rules, trumps &amp; tricks</div>
                  </div>
                  <div class="action-card-arrow">➔</div>
                </button>
              </div>

              <button
                type="button"
                class="btn-find-players-hero"
                id="btn-find-players-landing"
                aria-label="Find Players for 4-player online Quick Match"
              >
                <span class="find-players-icon">🌐</span>
                <span class="find-players-text">
                  <strong>Find Players (Quick Match)</strong>
                  <small>Match 4 online players • Randomized 2v2 teams</small>
                </span>
                <span class="action-card-arrow">➔</span>
              </button>

              <div class="start-quick-Hub-row" aria-label="Quick Player Actions">
                <button type="button" class="btn-hub-chip" data-hub="tutorial">🎓 Interactive Tutorial</button>
                <button type="button" class="btn-hub-chip gold-highlight" data-hub="daily">🎁 Daily Reward</button>
                <button type="button" class="btn-hub-chip" data-hub="profile">👤 Profile &amp; Stats</button>
                <button type="button" class="btn-hub-chip" data-hub="leaderboard">🏆 Leaderboard</button>
                <button type="button" class="btn-hub-chip" data-hub="settings">⚙️ Themes &amp; Speed</button>
              </div>

              ${isCrazyGamesBuild() ? '' : `
              <div class="landing-legal-links" aria-label="Legal Links" style="margin-top: 12px; display: flex; align-items: center; justify-content: center; gap: 10px; font-size: 0.74rem; color: #94a3b8;">
                <a href="${getPublicOrigin()}/privacy" target="_blank" rel="noopener noreferrer" style="color: #94a3b8; text-decoration: underline;">Privacy Policy</a>
                <span aria-hidden="true">•</span>
                <a href="${getPublicOrigin()}/terms" target="_blank" rel="noopener noreferrer" style="color: #94a3b8; text-decoration: underline;">Terms of Service</a>
              </div>
              `}
            </div>
          </div>

          <!-- ========================================================
               STAGE 2: IMMERSIVE FULL-SCREEN TUTORIAL VIDEO
               ======================================================== -->
          <div class="landing-stage-video immersive-video-overlay" id="landing-stage-video" style="display: none;">
            <!-- Only Visible Control: Top-Right Start Button -->
            <button type="button" class="btn-immersive-skip" id="btn-skip-video-early" aria-label="I Know, Let's Start!">
              <span>I Know, Let’s Start!</span>
              <span class="skip-icon">➔</span>
            </button>

            <!-- Responsive Full-Screen Video Player -->
            <div class="video-player-wrapper landing-video-container immersive-video-frame" id="landing-video-wrapper">
              <video
                id="landing-tutorial-video"
                class="gameplay-video immersive-fullscreen-video"
                playsinline
                webkit-playsinline
                x5-playsinline
                preload="auto"
                poster="${assetUrl('videos/28-cards-how-to-play-poster.jpg')}"
                aria-label="28 Cards How to Play Tutorial Video"
              >
                <source src="${assetUrl('videos/28-cards-how-to-play.mp4')}" type="video/mp4" />
                <p>Your browser does not support HTML5 video.</p>
              </video>
            </div>

            <!-- Fallback elements for test backwards-compatibility -->
            <div id="video-finished-card" style="display: none;">
              <button type="button" class="btn-start-game-main btn-video-start-action" id="btn-video-start-game">
                <span>🎮 Start Game</span>
              </button>
            </div>
            <button type="button" class="btn-video-back" id="btn-video-back" style="display: none;" aria-label="Back">
              <span>Back</span>
            </button>
          </div>

          <!-- ========================================================
               STAGE 3: PLAYER SETUP & GAME MODE PAGE
               "after landing page, there should be another page, where players can write their avatar/name and option to play with bot or multiplayer like earlier"
               ======================================================== -->
          <div class="landing-stage-setup" id="landing-stage-setup" style="display: none;">
            <div class="stage-distinct-nav">
              <button type="button" class="btn-setup-back distinct-back-link" id="btn-setup-back" aria-label="Back to Rules & Tutorial">
                <span class="back-arrow">←</span>
                <span class="back-text">Rules &amp; Tutorial</span>
              </button>
            </div>

            <div class="setup-card-box">
              <div class="setup-header">
                <h2 class="setup-heading">Player Profile &amp; Table Mode</h2>
                <p class="setup-subtext">Set your player identity and choose how you want to play</p>
              </div>

              <form id="start-game-form" class="start-screen-form" onsubmit="return false;">
                <!-- Compact Identity Row: Circular Avatar Button (with edit pencil) + Name Input side-by-side -->
                <div class="start-field-group">
                  <label for="player-name-input" class="start-field-label">
                    <span class="label-icon">👤</span> Your Profile
                  </label>
                  <div class="compact-identity-row">
                    <button
                      type="button"
                      class="compact-avatar-trigger"
                      id="btn-open-avatar-picker"
                      aria-label="Change Avatar (current: ${this.selectedAvatar})"
                      title="Tap to change avatar"
                    >
                      <span class="compact-avatar-emoji" id="selected-avatar-preview">${this.selectedAvatar}</span>
                      <span class="compact-avatar-edit-badge" aria-hidden="true">✏️</span>
                    </button>
                    <input
                      type="text"
                      id="player-name-input"
                      class="start-text-input"
                      placeholder="Enter your name (e.g. Sultan, Raj, Sam)"
                      maxlength="20"
                      autocomplete="name"
                      value="${savedName}"
                      required
                    />
                  </div>
                </div>

                <!-- Compact Popup / Bottom-Sheet Avatar Picker (hidden until avatar icon clicked) -->
                <div class="avatar-picker-backdrop" id="avatar-picker-backdrop" style="display: none;" role="dialog" aria-modal="true" aria-label="Choose Your Avatar">
                  <div class="avatar-picker-sheet" id="avatar-picker-sheet">
                    <div class="avatar-picker-header">
                      <span class="avatar-picker-title">🎭 Choose Avatar</span>
                      <button type="button" class="avatar-picker-close" id="btn-close-avatar-picker" aria-label="Close avatar picker">✕</button>
                    </div>
                    <div class="start-avatar-grid avatar-popup-grid" role="radiogroup" aria-label="Avatar options">
                      ${this.avatars.map(av => `
                        <button
                          type="button"
                          class="avatar-option-btn ${av === this.selectedAvatar ? 'active' : ''}"
                          data-avatar="${av}"
                          aria-label="Avatar ${av}"
                          aria-pressed="${av === this.selectedAvatar ? 'true' : 'false'}"
                        >
                          ${av}
                        </button>
                      `).join('')}
                    </div>
                  </div>
                </div>

                <!-- Game Mode Selection: Highlighted, Bold & Crystal Clear -->
                <div class="start-field-group start-game-mode-group">
                  <div class="start-field-label-row">
                    <label class="start-field-label">
                      <span class="label-icon">🎮</span> Select Game Mode
                    </label>
                    <span class="mode-select-guide-badge">Choose 1 of 2</span>
                  </div>
                  <div class="start-mode-options" aria-label="Game Mode Options">
                    <button type="button" class="start-mode-pill active is-selected" id="btn-start-solo" data-mode="SOLO">
                      <div class="mode-icon-box mode-icon-solo">
                        <span class="mode-emoji">🃏</span>
                      </div>
                      <div class="mode-text">
                        <div class="mode-title-row">
                          <span class="mode-name">Single Player</span>
                          <span class="mode-state-tag active-tag">▶ Tap to Play</span>
                        </div>
                        <span class="mode-hint">Instant 4-player match with Ace, Maverick &amp; Shadow • No waiting</span>
                      </div>
                      <span class="mode-arrow">➔</span>
                    </button>

                    <button type="button" class="start-mode-pill btn-open-multiplayer-action" id="btn-open-multiplayer" data-mode="MULTIPLAYER">
                      <div class="mode-icon-box mode-icon-mp">
                        <span class="mode-emoji">👥</span>
                      </div>
                      <div class="mode-text">
                        <div class="mode-title-row">
                          <span class="mode-name">Play with Friends</span>
                          <span class="mode-state-tag multiplayer-tag">🌐 Room Setup</span>
                        </div>
                        <span class="mode-hint">Create private table or join room with friends</span>
                      </div>
                      <span class="mode-arrow">➔</span>
                    </button>
                  </div>
                </div>

                <!-- Difficulty Selector (Unified Block) -->
                <div class="start-field-group start-difficulty-block">
                  <label class="start-field-label">
                    <span class="label-icon">🧠</span> Difficulty Level
                  </label>
                  <div class="difficulty-pill-group" role="radiogroup" aria-label="Difficulty Level">
                    <button type="button" class="difficulty-pill-btn ${this.selectedDifficulty === 'easy' ? 'active' : ''}" data-diff="easy" aria-pressed="${this.selectedDifficulty === 'easy' ? 'true' : 'false'}">🌱 Easy</button>
                    <button type="button" class="difficulty-pill-btn ${this.selectedDifficulty === 'medium' ? 'active' : ''}" data-diff="medium" aria-pressed="${this.selectedDifficulty === 'medium' ? 'true' : 'false'}">⚔️ Medium</button>
                    <button type="button" class="difficulty-pill-btn ${this.selectedDifficulty === 'hard' ? 'active' : ''}" data-diff="hard" aria-pressed="${this.selectedDifficulty === 'hard' ? 'true' : 'false'}">👑 Hard</button>
                  </div>
                  <div class="difficulty-desc-hint" id="difficulty-desc-hint">
                    ${this.selectedDifficulty === 'easy'
        ? 'Beginner-friendly opponents with conservative bidding and simpler plays'
        : (this.selectedDifficulty === 'hard'
          ? 'Advanced card tracking, sharp bidding, trump pulls & partner play'
          : 'Balanced strategy considering played cards, trumps & teamwork')}
                  </div>
                </div>

                <!-- Quick Special Modes: Public Matchmaking, Practice Mode & Tournament Cup -->
                <div class="start-quick-Hub-row" style="margin-top: 8px;">
                  <button type="button" class="btn-hub-chip gold-highlight" id="btn-start-public-match">🌐 Find Players (Quick Match)</button>
                  <button type="button" class="btn-hub-chip" id="btn-start-practice-mode">🎓 Practice (Hints ON)</button>
                  <button type="button" class="btn-hub-chip gold-highlight" id="btn-start-tournament">🏆 Tournament Cup</button>
                </div>
              </form>
            </div>
          </div>

          <!-- ========================================================
               STAGE 4: DEDICATED PLAY WITH FRIENDS (MULTIPLAYER) PAGE
               "when play with friends, another page should open"
               ======================================================== -->
          <div class="landing-stage-setup landing-stage-multiplayer" id="landing-stage-multiplayer" style="${defaultRoom ? 'display: block;' : 'display: none;'}">
            <div class="stage-distinct-nav">
              <button type="button" class="btn-setup-back distinct-back-link" id="btn-multiplayer-back" aria-label="Back to Profile Setup">
                <span class="back-arrow">←</span>
                <span class="back-text">Profile &amp; Setup</span>
              </button>
            </div>

            <div class="setup-card-box">
              <div class="setup-header">
                <h2 class="setup-heading">Play with Friends</h2>
                <p class="setup-subtext">Host a private 4-player table or join an existing game</p>
              </div>

              <!-- Multiplayer Action Zones Grid: Vertical Cards with Sleek Presentation -->
              <div class="mp-flow-grid">
                <!-- Card 1: Create / Host a Private Table -->
                <div class="mp-box mp-host-box">
                  <div class="mp-card-top-row">
                    <span class="mp-card-badge gold">Host Game</span>
                  </div>
                  <div class="mp-box-icon-wrap">
                    <span class="mp-box-icon">🏠</span>
                  </div>
                  <div class="mp-box-text">
                    <h3 class="mp-box-title">Create Table</h3>
                    <p class="mp-box-desc">Start a private 4-player match and invite your friends</p>
                  </div>

                  <!-- Room code is passed internally to Share/WhatsApp buttons but hidden from landing page per user request -->
                  <span class="mp-code-val" id="mp-host-code-display" style="display: none !important;">${hostRoomCode}</span>

                  <div class="mp-action-spacer"></div>

                  <button type="button" class="btn-start-game-main btn-create-room-start" id="btn-create-room-start">
                    <span>🎮 Create Table &amp; Enter</span>
                  </button>
                </div>

                <!-- Sleek Visual "OR" Divider -->
                <div class="mp-flow-divider">
                  <span class="mp-divider-line"></span>
                  <span class="mp-divider-pill">OR</span>
                  <span class="mp-divider-line"></span>
                </div>

                <!-- Card 2: Join an Existing Table -->
                <div class="mp-box mp-join-box">
                  <div class="mp-card-top-row">
                    <span class="mp-card-badge blue">Join Game</span>
                  </div>
                  <div class="mp-box-icon-wrap">
                    <span class="mp-box-icon">🔑</span>
                  </div>
                  <div class="mp-box-text">
                    <h3 class="mp-box-title">Join Table</h3>
                    <p class="mp-box-desc">Enter the room code shared by your friend to join</p>
                  </div>

                  <div class="start-field-group mp-room-input-group" id="start-room-group">
                    <input
                      type="text"
                      id="start-room-input"
                      class="start-text-input start-room-code"
                      placeholder="ROOM CODE"
                      maxlength="10"
                      value="${defaultRoom}"
                      autocomplete="off"
                    />
                  </div>

                  <button type="button" class="btn-start-game-main btn-join-room-submit" id="btn-join-room-submit">
                    <span>🚀 Join Table</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>
    `;

    this.attachEvents();
  }

  private attachEvents(): void {
    const wrapper = this.mountEl.querySelector('#start-screen-wrapper') as HTMLElement | null;
    const form = this.mountEl.querySelector('#start-game-form') as HTMLFormElement | null;
    const nameInput = this.mountEl.querySelector('#player-name-input') as HTMLInputElement | null;
    const roomInput = this.mountEl.querySelector('#start-room-input') as HTMLInputElement | null;
    const avatarBtns = this.mountEl.querySelectorAll('.avatar-option-btn');
    const modePills = this.mountEl.querySelectorAll('.start-mode-pill');
    const roomGroup = this.mountEl.querySelector('#start-room-group') as HTMLElement | null;

    const tutorialVideo = this.mountEl.querySelector('#landing-tutorial-video') as HTMLVideoElement | null;
    const videoFinishedCard = this.mountEl.querySelector('#video-finished-card') as HTMLElement | null;
    const videoInProgressActions = this.mountEl.querySelector('#video-in-progress-actions') as HTMLElement | null;
    const videoWrapper = this.mountEl.querySelector('#landing-video-wrapper') as HTMLElement | null;

    let pendingStartTimer: ReturnType<typeof setTimeout> | null = null;

    // Helper: start game with transition
    const triggerStartGame = (
      overrideRoomId?: string,
      overrideMode?: 'SOLO' | 'MULTIPLAYER',
      extraOpts?: Partial<StartGameOptions>
    ) => {
      if (pendingStartTimer) {
        clearTimeout(pendingStartTimer);
        pendingStartTimer = null;
      }

      let name = (nameInput?.value || '').trim();
      if (!name) {
        name = 'Player';
      }

      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('28_player_name', name);
        localStorage.setItem('28_player_avatar', this.selectedAvatar);
        localStorage.setItem('28_ai_difficulty', extraOpts?.difficulty || this.selectedDifficulty);
        localStorage.setItem('28cards_experience_level', this.selectedExperience);
        localStorage.setItem('28cards_hints', (extraOpts?.isPracticeMode || this.selectedExperience === 'beginner') ? 'true' : 'false');
      }

      // Stop any video playback
      if (tutorialVideo) {
        tutorialVideo.pause();
      }

      const activeMode = overrideMode || this.selectedMode;
      let targetRoomId = 'solo_' + Math.random().toString(36).substring(2, 9);
      if (activeMode === 'MULTIPLAYER') {
        if (extraOpts?.isCreateRoom) {
          const joinInputCode = (roomInput?.value || '').trim().toUpperCase();
          targetRoomId = (overrideRoomId || '').trim().toUpperCase() || this.generateFreshRoomCode(joinInputCode);
        } else {
          const customCode = (overrideRoomId || roomInput?.value || '').trim().toUpperCase();
          targetRoomId = customCode || this.hostRoomCode || (this.mountEl.querySelector('#mp-host-code-display')?.textContent || '').trim() || this.generateFreshRoomCode();
        }
      }

      // Smooth exit transition
      if (wrapper) {
        wrapper.classList.add('landing-transition-out');
      }
      if (typeof document !== 'undefined') {
        document.body.classList.remove('landing-no-scroll');
        document.documentElement.classList.remove('landing-no-scroll');
      }

      pendingStartTimer = setTimeout(() => {
        pendingStartTimer = null;
        this.onStart({
          playerName: name,
          avatar: this.selectedAvatar,
          mode: activeMode,
          roomId: targetRoomId,
          difficulty: extraOpts?.difficulty || this.selectedDifficulty,
          experienceLevel: extraOpts?.isPracticeMode ? 'beginner' : this.selectedExperience,
          isPracticeMode: extraOpts?.isPracticeMode,
          isTournament: extraOpts?.isTournament,
          tournamentStage: extraOpts?.tournamentStage,
          isPublicMatch: extraOpts?.isPublicMatch,
          isCreateRoom: extraOpts?.isCreateRoom
        });
      }, 180);
    };

    // Landing Page Experience Level Selector (Beginner vs Experienced Player)
    this.mountEl.querySelectorAll('[data-experience-level]').forEach(btn => {
      btn.addEventListener('click', () => {
        const level = btn.getAttribute('data-experience-level') === 'experienced' ? 'experienced' : 'beginner';
        this.selectedExperience = level;
        this.mountEl.querySelectorAll('[data-experience-level]').forEach(b => {
          const isAct = b.getAttribute('data-experience-level') === level;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        });
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('28cards_experience_level', level);
          localStorage.setItem('28cards_hints', level === 'beginner' ? 'true' : 'false');
        }
        if (typeof document !== 'undefined' && document.body) {
          document.body.setAttribute('data-experience', level);
        }
        this.onExperienceChange?.(level);
      });
    });

    // Difficulty selector pills
    const diffDescMap: Record<'easy' | 'medium' | 'hard', string> = {
      easy: 'Beginner-friendly opponents with conservative bidding and simpler plays',
      medium: 'Balanced strategy considering played cards, trumps & teamwork',
      hard: 'Advanced card tracking, sharp bidding, trump pulls & partner play'
    };
    const diffDescEl = this.mountEl.querySelector('#difficulty-desc-hint') as HTMLElement | null;
    this.mountEl.querySelectorAll('.difficulty-pill-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const raw = btn.getAttribute('data-diff');
        const diff: 'easy' | 'medium' | 'hard' = raw === 'easy' || raw === 'hard' ? raw : 'medium';
        this.selectedDifficulty = diff;
        this.mountEl.querySelectorAll('.difficulty-pill-btn').forEach(b => {
          const isAct = b === btn;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        });
        if (diffDescEl) {
          diffDescEl.textContent = diffDescMap[diff];
        }
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('28_ai_difficulty', diff);
        }
      });
    });

    // Special mode buttons: Quick Match (Find Players), Practice Mode, Tournament Cup
    this.mountEl.querySelector('#btn-find-players-landing')?.addEventListener('click', () => {
      triggerStartGame('PUBLIC_QUEUE', 'MULTIPLAYER', { isPublicMatch: true });
    });
    this.mountEl.querySelector('#btn-start-public-match')?.addEventListener('click', () => {
      triggerStartGame('PUBLIC_QUEUE', 'MULTIPLAYER', { isPublicMatch: true });
    });
    this.mountEl.querySelector('#btn-start-practice-mode')?.addEventListener('click', () => {
      triggerStartGame(undefined, 'SOLO', { difficulty: 'easy', isPracticeMode: true });
    });
    this.mountEl.querySelector('#btn-start-tournament')?.addEventListener('click', () => {
      triggerStartGame(undefined, 'SOLO', { difficulty: 'easy', isTournament: true, tournamentStage: 1 });
    });

    // Quick Hub action buttons (Profile, Daily Rewards, Leaderboard, Tutorial, Settings)
    this.mountEl.querySelectorAll('[data-hub]').forEach(btn => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-hub') as HubAction | null;
        if (act) this.onHubAction?.(act);
      });
    });

    // Stage elements
    const stageQuestion = this.mountEl.querySelector('#landing-stage-question') as HTMLElement | null;
    const stageVideo = this.mountEl.querySelector('#landing-stage-video') as HTMLElement | null;
    const stageSetup = this.mountEl.querySelector('#landing-stage-setup') as HTMLElement | null;
    const stageMultiplayer = this.mountEl.querySelector('#landing-stage-multiplayer') as HTMLElement | null;
    const backBtn = this.mountEl.querySelector('#btn-video-back') as HTMLButtonElement | null;
    const setupBackBtn = this.mountEl.querySelector('#btn-setup-back') as HTMLButtonElement | null;
    const mpBackBtn = this.mountEl.querySelector('#btn-multiplayer-back') as HTMLButtonElement | null;
    const openMpBtn = this.mountEl.querySelector('#btn-open-multiplayer') as HTMLElement | null;
    const createRoomStartBtn = this.mountEl.querySelector('#btn-create-room-start') as HTMLButtonElement | null;
    const joinRoomSubmitBtn = this.mountEl.querySelector('#btn-join-room-submit') as HTMLButtonElement | null;

    const cardElement = this.mountEl.querySelector('#landing-card-element') as HTMLElement | null;
    if (this.selectedMode === 'MULTIPLAYER' && cardElement) {
      cardElement.classList.add('in-multiplayer');
    }

    const navigateToMultiplayer = () => {
      if (tutorialVideo) {
        tutorialVideo.pause();
      }
      if (cardElement) {
        cardElement.classList.add('in-multiplayer');
      }
      if (stageQuestion) stageQuestion.style.display = 'none';
      if (stageVideo) stageVideo.style.display = 'none';
      if (stageSetup) stageSetup.style.display = 'none';
      if (stageMultiplayer) {
        stageMultiplayer.style.display = 'block';
        stageMultiplayer.classList.add('landing-fade-in');
      }
      this.selectedMode = 'MULTIPLAYER';
      if (typeof document !== 'undefined') {
        document.body.classList.add('landing-no-scroll');
        document.documentElement.classList.add('landing-no-scroll');
      }
    };

    const navigateToSetup = () => {
      if (tutorialVideo) {
        tutorialVideo.pause();
      }
      if (cardElement) {
        cardElement.classList.remove('in-multiplayer');
      }
      if (stageQuestion) stageQuestion.style.display = 'none';
      if (stageVideo) stageVideo.style.display = 'none';
      if (stageMultiplayer) stageMultiplayer.style.display = 'none';
      if (stageSetup) {
        stageSetup.style.display = 'block';
        stageSetup.classList.add('landing-fade-in');
      }
      this.selectedMode = 'SOLO';
      if (typeof document !== 'undefined') {
        document.body.classList.add('landing-no-scroll');
        document.documentElement.classList.add('landing-no-scroll');
      }
      setTimeout(() => {
        if (typeof nameInput?.focus === 'function' && !nameInput.value.trim()) {
          try {
            nameInput.focus({ preventScroll: true });
          } catch {
            nameInput.focus();
          }
        }
      }, 100);
    };

    const navigateToQuestion = () => {
      if (tutorialVideo) {
        tutorialVideo.pause();
      }
      if (stageVideo) stageVideo.style.display = 'none';
      if (stageSetup) stageSetup.style.display = 'none';
      if (stageMultiplayer) stageMultiplayer.style.display = 'none';
      if (stageQuestion) {
        stageQuestion.style.display = 'block';
        stageQuestion.classList.add('landing-fade-in');
      }
      if (typeof document !== 'undefined') {
        document.body.classList.add('landing-no-scroll');
        document.documentElement.classList.add('landing-no-scroll');
      }
    };

    // 1. Option 1: "I Know the Rules – Skip" Button -> navigates to Player Profile & Mode Setup page
    const skipRulesBtn = this.mountEl.querySelector('#btn-skip-rules') as HTMLButtonElement | null;
    skipRulesBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToSetup();
    });

    // Back to Choices button inside Setup Stage
    setupBackBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToQuestion();
    });

    // Helper to enter immersive full-screen video mode
    const enterFullscreenVideo = () => {
      if (stageQuestion) stageQuestion.style.display = 'none';
      if (stageSetup) stageSetup.style.display = 'none';
      if (stageMultiplayer) stageMultiplayer.style.display = 'none';

      if (stageVideo) {
        stageVideo.style.display = 'flex';
        stageVideo.classList.remove('immersive-fade-out');
        stageVideo.classList.add('immersive-active');
      }

      if (typeof document !== 'undefined') {
        document.body.classList.add('video-immersive-active');
        document.documentElement.classList.add('video-immersive-active');
      }

      if (tutorialVideo) {
        tutorialVideo.currentTime = 0;
        tutorialVideo.defaultPlaybackRate = 1.25;
        tutorialVideo.playbackRate = 1.25;
        // User clicked "Watch How to Play" - direct user interaction permits audio playback
        tutorialVideo.muted = false;
        tutorialVideo.volume = 1.0;
        const playPromise = tutorialVideo.play();
        if (playPromise !== undefined) {
          playPromise.then(() => {
            tutorialVideo.playbackRate = 1.25;
          }).catch((err) => {
            console.log('Autoplay unmuted blocked by policy, trying muted:', err);
            tutorialVideo.muted = true;
            tutorialVideo.playbackRate = 1.25;
            tutorialVideo.play().catch(() => { });
          });
        }
      }
    };

    // Helper to smoothly exit immersive full-screen video mode and return to game setup
    const exitFullscreenVideoAndProceed = () => {
      if (tutorialVideo) {
        tutorialVideo.pause();
      }

      if (videoFinishedCard) {
        videoFinishedCard.style.display = 'flex';
      }

      if (stageVideo) {
        stageVideo.classList.add('immersive-fade-out');
        stageVideo.classList.remove('immersive-active');
        stageVideo.style.display = 'none';
      }

      if (typeof document !== 'undefined') {
        document.body.classList.remove('video-immersive-active');
        document.documentElement.classList.remove('video-immersive-active');
      }

      // Immediately switch to setup stage so DOM display and state update synchronously
      navigateToSetup();

      if (stageVideo) {
        setTimeout(() => {
          stageVideo.classList.remove('immersive-fade-out');
        }, 220);
      }
    };

    // 2. Option 2: "Watch How to Play" Button -> launches immersive full-screen video
    const watchTutorialBtn = this.mountEl.querySelector('#btn-watch-tutorial') as HTMLButtonElement | null;
    watchTutorialBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      enterFullscreenVideo();
    });

    // Back to Choices button (if triggered)
    backBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      exitFullscreenVideoAndProceed();
    });

    // The ONLY visible control: Top-Right Skip Button
    const skipEarlyBtn = this.mountEl.querySelector('#btn-skip-video-early') as HTMLButtonElement | null;
    skipEarlyBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      exitFullscreenVideoAndProceed();
    });

    // Tap/Click video to Play/Pause without distractions
    tutorialVideo?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (tutorialVideo.paused) {
        tutorialVideo.play().catch(() => { });
      } else {
        tutorialVideo.pause();
      }
    });

    // When video ends, smoothly exit full-screen and return to Game Setup screen
    tutorialVideo?.addEventListener('ended', () => {
      exitFullscreenVideoAndProceed();
    });
    tutorialVideo?.addEventListener('timeupdate', () => {
      if (tutorialVideo.duration && tutorialVideo.currentTime >= tutorialVideo.duration - 0.4) {
        exitFullscreenVideoAndProceed();
      }
    });

    // Keyboard ESC key to skip
    const handleVideoKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stageVideo && stageVideo.style.display !== 'none') {
        exitFullscreenVideoAndProceed();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', handleVideoKeydown);
    }

    // Fallback start game button
    const videoStartGameBtn = this.mountEl.querySelector('#btn-video-start-game') as HTMLButtonElement | null;
    videoStartGameBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      exitFullscreenVideoAndProceed();
    });

    // Profile Drawer Toggle
    const profileToggleBtn = this.mountEl.querySelector('#btn-toggle-profile-drawer') as HTMLButtonElement | null;
    const profileDrawerBody = this.mountEl.querySelector('#drawer-body-collapsible') as HTMLElement | null;
    const drawerChevron = this.mountEl.querySelector('#drawer-chevron') as HTMLElement | null;

    profileToggleBtn?.addEventListener('click', () => {
      if (!profileDrawerBody) return;
      const isCurrentlyOpen = profileDrawerBody.style.display !== 'none';
      profileDrawerBody.style.display = isCurrentlyOpen ? 'none' : 'block';
      profileToggleBtn.setAttribute('aria-expanded', isCurrentlyOpen ? 'false' : 'true');
      if (drawerChevron) {
        drawerChevron.textContent = isCurrentlyOpen ? '▾' : '▴';
      }
    });

    // Compact Avatar Popup / Bottom-Sheet Trigger & Auto-Close Selection
    const avatarTriggerBtn = this.mountEl.querySelector('#btn-open-avatar-picker') as HTMLButtonElement | null;
    const avatarBackdrop = this.mountEl.querySelector('#avatar-picker-backdrop') as HTMLElement | null;
    const avatarCloseBtn = this.mountEl.querySelector('#btn-close-avatar-picker') as HTMLButtonElement | null;
    const avatarPreviewEl = this.mountEl.querySelector('#selected-avatar-preview') as HTMLElement | null;

    const openAvatarPicker = () => {
      if (avatarBackdrop) {
        avatarBackdrop.style.display = 'flex';
      }
    };
    const closeAvatarPicker = () => {
      if (avatarBackdrop) {
        avatarBackdrop.style.display = 'none';
      }
    };

    avatarTriggerBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      openAvatarPicker();
    });
    avatarCloseBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      closeAvatarPicker();
    });
    avatarBackdrop?.addEventListener('click', (e) => {
      if (e.target === avatarBackdrop) closeAvatarPicker();
    });

    avatarBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        avatarBtns.forEach(b => {
          b.classList.remove('active');
          b.setAttribute('aria-pressed', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-pressed', 'true');
        const av = btn.getAttribute('data-avatar');
        if (av) {
          this.selectedAvatar = av;
          if (avatarPreviewEl) avatarPreviewEl.textContent = av;
          avatarTriggerBtn?.setAttribute('aria-label', `Change Avatar (current: ${av})`);
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('28_player_avatar', av);
          }
        }
        closeAvatarPicker();
      });
    });

    // Mode selection & direct launch for Single Player / Multiplayer setup
    let lastSoloTapAt = 0;
    const handleStartSolo = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastSoloTapAt < 400) return;
      lastSoloTapAt = now;
      this.selectedMode = 'SOLO';
      modePills.forEach(p => p.classList.toggle('active', p.getAttribute('data-mode') === 'SOLO'));
      triggerStartGame(undefined, 'SOLO');
    };

    const startSoloBtn = this.mountEl.querySelector('#btn-start-solo') as HTMLElement | null;
    startSoloBtn?.addEventListener('click', handleStartSolo);
    startSoloBtn?.addEventListener('touchend', handleStartSolo);

    modePills.forEach(pill => {
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        modePills.forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        const mode = pill.getAttribute('data-mode') as 'SOLO' | 'MULTIPLAYER';
        this.selectedMode = mode;
        if (mode === 'MULTIPLAYER') {
          navigateToMultiplayer();
        } else if (mode === 'SOLO') {
          handleStartSolo(e);
        }
      });
    });

    // "Play with Friends" dedicated page button & back button
    openMpBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToMultiplayer();
    });

    mpBackBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      navigateToSetup();
    });

    let lastCreateTapAt = 0;
    const handleCreateRoomStart = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      const now = Date.now();
      if (now - lastCreateTapAt < 400) return;
      lastCreateTapAt = now;

      const joinInputCode = (roomInput?.value || '').trim().toUpperCase();
      const freshCode = this.generateFreshRoomCode(joinInputCode || this.hostRoomCode);
      this.hostRoomCode = freshCode;
      triggerStartGame(freshCode, 'MULTIPLAYER', { isCreateRoom: true });
    };
    createRoomStartBtn?.addEventListener('click', handleCreateRoomStart);
    createRoomStartBtn?.addEventListener('touchend', handleCreateRoomStart);

    const handleJoinRoomSubmit = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      const code = (roomInput?.value || '').trim().toUpperCase();
      if (!code) {
        if (roomInput) {
          roomInput.focus();
          roomInput.style.borderColor = '#ef4444';
          roomInput.placeholder = 'ENTER CODE';
          setTimeout(() => {
            roomInput.style.borderColor = '';
            roomInput.placeholder = 'ROOM CODE';
          }, 2000);
        }
        return;
      }
      triggerStartGame(code, 'MULTIPLAYER');
    };
    joinRoomSubmitBtn?.addEventListener('click', handleJoinRoomSubmit);
    joinRoomSubmitBtn?.addEventListener('touchend', handleJoinRoomSubmit);

    roomInput?.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const code = (roomInput.value || '').trim().toUpperCase();
        if (!code) {
          roomInput.focus();
          roomInput.style.borderColor = '#ef4444';
          roomInput.placeholder = 'ENTER CODE';
          setTimeout(() => {
            roomInput.style.borderColor = '';
            roomInput.placeholder = 'ROOM CODE';
          }, 2000);
          return;
        }
        triggerStartGame(code, 'MULTIPLAYER');
      }
    });

    // WhatsApp & Share Link Handlers
    const shareWaBtn = this.mountEl.querySelector('#btn-share-whatsapp') as HTMLAnchorElement | null;
    const shareLinkBtn = this.mountEl.querySelector('#btn-share-link') as HTMLButtonElement | null;

    const getOrGenerateRoomCode = (): string => {
      let code = (roomInput?.value || '').trim().toUpperCase();
      if (!code) {
        code = this.hostRoomCode || (this.mountEl.querySelector('#mp-host-code-display')?.textContent || '').trim() || `RM${Math.floor(1000 + Math.random() * 9000)}`;
      }
      return code;
    };

    shareWaBtn?.addEventListener('click', (e) => {
      const code = getOrGenerateRoomCode();
      const origin = getPublicOrigin();
      const shareUrl = `${origin}/?room=${code}`;
      const msg = `Join me for a game of 28 Cards-Gnanamai! Table Room: ${code}\nPlay here: ${shareUrl}`;
      const isMobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const waUrl = isMobile
        ? `whatsapp://send?text=${encodeURIComponent(msg)}`
        : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
      if (shareWaBtn) {
        shareWaBtn.href = isMobile ? waUrl : `https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`;
      }
      if (isMobile) {
        e.preventDefault();
        window.location.href = waUrl;
      }
    });

    shareLinkBtn?.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const code = getOrGenerateRoomCode();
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

      const textEl = shareLinkBtn.querySelector('.share-link-text');
      if (textEl) {
        const orig = textEl.textContent;
        textEl.textContent = '✓ Copied!';
        shareLinkBtn.classList.add('copied');
        setTimeout(() => {
          textEl.textContent = orig;
          shareLinkBtn.classList.remove('copied');
        }, 2200);
      }

      if (typeof navigator !== 'undefined' && navigator.share) {
        try {
          const shareData: ShareData = {
            title: '28 Card Game - Gnanamai',
            url: shareUrl
          };
          let canShareSafe = true;
          try {
            if (typeof navigator.canShare === 'function') {
              canShareSafe = navigator.canShare(shareData);
            }
          } catch {
            canShareSafe = true;
          }
          if (canShareSafe) {
            await navigator.share(shareData);
          }
        } catch (err: any) {
          if (err?.name !== 'AbortError') {
            console.warn('Native share dismissed or unavailable:', err);
          }
        }
      }
    });

    // Form submit button & click handler
    const startGameSubmitBtn = this.mountEl.querySelector('#btn-start-game-submit') as HTMLButtonElement | null;
    startGameSubmitBtn?.addEventListener('click', (e) => {
      e.preventDefault();
      triggerStartGame();
    });

    form?.addEventListener('submit', (e) => {
      e.preventDefault();
      triggerStartGame();
    });

    nameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        triggerStartGame();
      }
    });
  }
}
