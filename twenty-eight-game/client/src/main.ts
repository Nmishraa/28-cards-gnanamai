import { GameState, PlayerSeat, Suit, PlayerStatsRecord, PlayHint } from '../../shared/types.js';
import { TableView } from './ui/table-view.js';
import { ModalManager } from './ui/modals.js';
import { StartScreen, StartGameOptions, HubAction } from './ui/start-screen.js';
import { sound } from './audio/sound-effects.js';
import { getApiBaseUrl, getWsUrl, isNativeApp, isCrazyGamesBuild, notifyCgGameplayStart, notifyCgGameplayStop } from './utils/platform.js';
import { App as CapApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';

class TwentyEightClient {
  private ws: WebSocket | null = null;
  private state: GameState | null = null;
  private mySeat: PlayerSeat = 0;
  private playerName: string = 'You (South)';
  private playerAvatar: string = '🤠';
  private roomId: string = 'SOLO_ROOM';
  private sessionId: string = '';
  private difficulty: 'easy' | 'medium' | 'hard' = 'medium';
  private isPracticeMode: boolean = false;
  private isTournament: boolean = false;
  private tournamentStage: 1 | 2 | 3 = 1;
  private isPublicMatch: boolean = false;
  private isInMatchmakingQueue: boolean = false;
  private isCreateRoom: boolean = false;
  private isReconnectingSession: boolean = false;
  private isGameStarted: boolean = false;
  private hintsEnabled: boolean = true;
  private animSpeed: 'slow' | 'normal' | 'fast' | 'off' = 'normal';
  private announcementMode: 'minimal' | 'detailed' = 'minimal';
  private experienceLevel: 'beginner' | 'experienced' = 'beginner';
  private currentTheme: string = 'classic';
  private pingInterval: any = null;
  private recordedRoundKey: string = '';
  private recordedMatchKey: string = '';

  private tableView: TableView;
  private modalManager: ModalManager;
  private startScreen: StartScreen;

  private lastTrickCount: number = 0;
  private lastPhase: string = '';
  private wasTrumpRevealed: boolean = false;
  private biddingConcludedRound: number = -1;
  private lastNotificationTimestamp: number = 0;
  private lastPlayerLeftPromptTime: number = 0;

  private get isSolo(): boolean {
    return !this.roomId || this.roomId === 'SOLO_ROOM' || this.roomId.startsWith('solo');
  }

  constructor() {
    const tableMount = document.getElementById('table-mount')!;
    const modalMount = document.getElementById('modal-mount')!;
    if (isCrazyGamesBuild() && typeof document !== 'undefined' && document.body) {
      document.body.classList.add('crazygames-mode');
    }

    // Restore persisted identity & preferences
    this.sessionId = this.getOrCreateSessionId();
    if (typeof localStorage !== 'undefined') {
      this.playerName = localStorage.getItem('28_player_name') || 'Player';
      this.playerAvatar = localStorage.getItem('28_player_avatar') || '🤠';
      this.currentTheme = localStorage.getItem('28cards_theme') || 'classic';
      this.animSpeed = (localStorage.getItem('28cards_anim_speed') as any) || 'normal';
      const savedExpLevel = localStorage.getItem('28cards_experience_level');
      this.experienceLevel = savedExpLevel === 'experienced' ? 'experienced' : 'beginner';
      const savedHints = localStorage.getItem('28cards_hints');
      this.hintsEnabled = savedHints !== null ? savedHints === 'true' : this.experienceLevel === 'beginner';
      const savedAnnMode = localStorage.getItem('28cards_announcement_mode');
      this.announcementMode = savedAnnMode === 'detailed' ? 'detailed' : 'minimal';
      document.body.setAttribute('data-theme', this.currentTheme);
      document.body.setAttribute('data-anim-speed', this.animSpeed);
      document.body.setAttribute('data-announcements', this.announcementMode);
      document.body.setAttribute('data-experience', this.experienceLevel);
    } else {
      document.body.setAttribute('data-announcements', this.announcementMode);
      document.body.setAttribute('data-experience', this.experienceLevel);
    }

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      this.roomId = roomParam.trim().toUpperCase();
    }

    this.modalManager = new ModalManager(modalMount);
    this.tableView = new TableView(tableMount, {
      onCardClick: (cardId) => this.handleCardClick(cardId),
      onAskTrumpClick: () => this.handleAskTrump(),
      onNextRoundClick: () => this.handleNextRound(),
      onRestartMatchClick: () => this.handleRestartMatch(),
      onCancelRematch: () => this.handleCancelRematch(),
      onExitClick: () => this.handleExitGame(),
      onProceedTrumpClick: () => this.handleProceedTrump(),
      onNextBidClick: () => this.handleNextBid(),
      onShowTrumpHelp: () => this.handleShowTrumpHelp(),
      onStartMatchClick: () => this.handleStartMatch(),
      onShowBiddingRecap: () => {
        sound.playClick();
        if (this.state) this.modalManager.showBiddingRecapModal(this.state, this.mySeat);
      },
      onStartBiddingClick: () => this.handleStartBidding(),
      onShowPreviousTrick: (trickIndex?: number) => {
        sound.playClick();
        if (this.state) {
          this.modalManager.showPreviousTrickModal(this.state, trickIndex);
        }
      },
      onSendEmoji: (emoji) => {
        sound.playEmojiPop();
        this.send({ type: 'CHAT', emoji });
      },
      onRequestHint: () => {
        sound.playClick();
        this.send({ type: 'REQUEST_HINT' });
      },
      onNextTournamentStage: () => this.handleAdvanceTournament(),
      onApproveJoinRequest: (requestId: string) => {
        sound.playClick();
        this.send({ type: 'APPROVE_JOIN', requestId });
      },
      onDeclineJoinRequest: (requestId: string) => {
        sound.playClick();
        this.send({ type: 'DECLINE_JOIN', requestId });
      },
      onCallDoubleClick: () => {
        sound.playClick();
        this.send({ type: 'CALL_DOUBLE' });
      },
      onCallRedoubleClick: () => {
        sound.playClick();
        this.send({ type: 'CALL_REDOUBLE' });
      },
      onDoublePassClick: () => {
        sound.playClick();
        this.send({ type: 'PASS_DOUBLE_CHALLENGE' });
      }
    });
    this.tableView.setHintsEnabled(this.hintsEnabled);
    this.tableView.setAnnouncementMode(this.announcementMode);
    this.tableView.setExperienceLevel(this.experienceLevel);

    this.startScreen = new StartScreen(
      tableMount,
      (options) => this.launchGame(options),
      (action) => this.handleHubAction(action),
      (level) => this.applyExperienceLevel(level)
    );

    this.initHeaderButtons();
    this.initNativeCapacitorFeatures();
    this.initDepartureListeners();

    // Seamlessly restore active table on browser refresh if sessionStorage has an active match
    const resumed = this.tryResumeActiveSession(roomParam);
    if (!resumed) {
      this.showStartScreen(Boolean(roomParam));
    }
  }

  private getOrCreateSessionId(): string {
    if (typeof localStorage === 'undefined') return `sess_${Date.now()}`;
    let sid = localStorage.getItem('28cards_session_id');
    if (!sid) {
      sid = `p28_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
      localStorage.setItem('28cards_session_id', sid);
    }
    return sid;
  }

  private saveActiveSession(): void {
    try {
      const payload = JSON.stringify({
        roomId: this.roomId,
        playerName: this.playerName,
        avatar: this.playerAvatar,
        difficulty: this.difficulty,
        isPracticeMode: this.isPracticeMode,
        isTournament: this.isTournament,
        tournamentStage: this.tournamentStage,
        isPublicMatch: this.isPublicMatch,
        ts: Date.now()
      });
      if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('28cards_active_session', payload);
      if (typeof localStorage !== 'undefined') localStorage.setItem('28cards_active_session', payload);
    } catch { /* ignore */ }
  }

  private clearActiveSession(): void {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('28cards_active_session');
      if (typeof localStorage !== 'undefined') localStorage.removeItem('28cards_active_session');
    } catch { /* ignore */ }
  }

  private tryResumeActiveSession(roomParam: string | null): boolean {
    try {
      const raw = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('28cards_active_session') : null)
        || (typeof localStorage !== 'undefined' ? localStorage.getItem('28cards_active_session') : null);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      // Only resume sessions from the last 10 minutes and matching room URL param if any
      if (!saved?.roomId || Date.now() - (saved.ts || 0) > 10 * 60 * 1000) {
        this.clearActiveSession();
        return false;
      }
      if (roomParam && roomParam.trim().toUpperCase() !== saved.roomId) return false;

      this.playerName = saved.playerName || this.playerName;
      this.playerAvatar = saved.avatar || this.playerAvatar;
      this.roomId = saved.roomId;
      this.difficulty = saved.difficulty || 'medium';
      this.isPracticeMode = Boolean(saved.isPracticeMode);
      this.isTournament = Boolean(saved.isTournament);
      this.tournamentStage = saved.tournamentStage || 1;
      this.isPublicMatch = Boolean(saved.isPublicMatch);
      this.isReconnectingSession = true;
      this.isGameStarted = true;
      document.body.classList.remove('landing-no-scroll');
      document.documentElement.classList.remove('landing-no-scroll');
      document.body.classList.add('game-playing');
      this.connectWebSocket();
      return true;
    } catch {
      return false;
    }
  }

  private launchGame(options: StartGameOptions): void {
    sound.playClick();
    if (sound.isMusicEnabled && !sound.isMuted) {
      sound.startBackgroundMusic();
    }
    this.playerName = options.playerName;
    this.playerAvatar = options.avatar;
    this.roomId = options.roomId;
    this.difficulty = options.difficulty || 'medium';
    this.isPracticeMode = Boolean(options.isPracticeMode);
    this.isTournament = Boolean(options.isTournament);
    this.tournamentStage = options.tournamentStage || 1;
    this.isPublicMatch = Boolean(options.isPublicMatch);
    this.isInMatchmakingQueue = Boolean(this.isPublicMatch && this.roomId === 'PUBLIC_QUEUE');
    this.isCreateRoom = Boolean(options.isCreateRoom);
    this.isReconnectingSession = false;
    this.isGameStarted = true;

    if (this.isPracticeMode) {
      this.applyExperienceLevel('beginner');
    } else if (options.experienceLevel) {
      this.applyExperienceLevel(options.experienceLevel);
    } else {
      this.applyExperienceLevel(this.experienceLevel);
    }

    document.body.classList.remove('landing-no-scroll');
    document.documentElement.classList.remove('landing-no-scroll');
    document.body.classList.add('game-playing');
    window.scrollTo(0, 0);

    this.lastTrickCount = 0;
    this.lastPhase = '';
    this.wasTrumpRevealed = false;
    this.recordedRoundKey = '';
    this.recordedMatchKey = '';
    this.state = null;

    if (!isCrazyGamesBuild()) {
      if (!this.isPublicMatch && this.roomId && this.roomId !== 'SOLO_ROOM' && !this.roomId.startsWith('solo')) {
        window.history.replaceState({}, '', `/?room=${this.roomId}`);
      } else {
        window.history.replaceState({}, '', '/');
      }
    }
    notifyCgGameplayStart();

    if (this.isInMatchmakingQueue) {
      this.tableView.renderQuickMatchQueueScreen({
        count: 1,
        maxPlayers: 4,
        players: [{ name: this.playerName || 'Player', avatar: this.playerAvatar || '🤠', joinedAt: Date.now() }],
        status: 'waiting',
        message: 'Connecting to Quick Match queue...',
        onCancel: () => this.handleCancelMatchmaking()
      });
    }

    // Active session is saved once seated (on WELCOME) so unapproved/pending guests never auto-resume on reload
    this.connectWebSocket();
  }

  private handleAdvanceTournament(): void {
    const nextStage = Math.min(3, (this.tournamentStage || 1) + 1) as 1 | 2 | 3;
    const nextDiff: 'easy' | 'medium' | 'hard' = nextStage === 3 ? 'hard' : 'medium';
    this.launchGame({
      playerName: this.playerName,
      avatar: this.playerAvatar,
      mode: 'SOLO',
      roomId: `solo_cup_${Date.now().toString(36)}`,
      difficulty: nextDiff,
      isTournament: true,
      tournamentStage: nextStage
    });
  }

  private async handleHubAction(action: HubAction): Promise<void> {
    sound.playClick();
    if (action === 'settings') {
      this.openSettingsModal();
    } else if (action === 'tutorial') {
      this.modalManager.showInteractiveTutorialModal(() => {
        this.launchGame({
          playerName: this.playerName || 'Player',
          avatar: this.playerAvatar || '🤠',
          mode: 'SOLO',
          roomId: `solo_prac_${Date.now().toString(36)}`,
          difficulty: 'easy',
          isPracticeMode: true
        });
      });
    } else if (action === 'profile') {
      await this.openProfileModal();
    } else if (action === 'daily') {
      await this.openDailyRewardsModal();
    } else if (action === 'leaderboard') {
      await this.openLeaderboardModal();
    }
  }

  private applyExperienceLevel(level: 'beginner' | 'experienced'): void {
    this.experienceLevel = level;
    const enableHints = level === 'beginner';
    this.hintsEnabled = enableHints;
    if (typeof document !== 'undefined' && document.body) {
      document.body.setAttribute('data-experience', level);
    }
    this.tableView.setExperienceLevel(level);
    this.tableView.setHintsEnabled(enableHints);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('28cards_experience_level', level);
      localStorage.setItem('28cards_hints', enableHints ? 'true' : 'false');
    }
  }

  private openSettingsModal(): void {
    this.modalManager.showSettingsModal({
      theme: this.currentTheme,
      animSpeed: this.animSpeed,
      announcementMode: this.announcementMode,
      soundMuted: sound.isMuted,
      musicEnabled: sound.isMusicEnabled,
      onThemeChange: (theme) => {
        sound.playClick();
        this.currentTheme = theme;
        document.body.setAttribute('data-theme', theme);
        if (typeof localStorage !== 'undefined') localStorage.setItem('28cards_theme', theme);
      },
      onAnimSpeedChange: (speed) => {
        sound.playClick();
        this.animSpeed = speed;
        document.body.setAttribute('data-anim-speed', speed);
        if (typeof localStorage !== 'undefined') localStorage.setItem('28cards_anim_speed', speed);
      },
      onAnnouncementModeChange: (mode) => {
        sound.playClick();
        this.announcementMode = mode;
        document.body.setAttribute('data-announcements', mode);
        this.tableView.setAnnouncementMode(mode);
        if (typeof localStorage !== 'undefined') localStorage.setItem('28cards_announcement_mode', mode);
        if (this.state) {
          this.renderState();
        }
      },
      onSoundToggle: () => {
        const muted = sound.toggleMute();
        const audioBtn = document.getElementById('btn-header-audio');
        if (audioBtn) audioBtn.textContent = muted ? '🔇' : '🔊';
        return muted;
      },
      onMusicToggle: () => sound.toggleMusic()
    });
  }

  private async fetchProfile(): Promise<PlayerStatsRecord> {
    try {
      const url = `${getApiBaseUrl()}/api/profile/${encodeURIComponent(this.sessionId)}?name=${encodeURIComponent(this.playerName)}&avatar=${encodeURIComponent(this.playerAvatar)}`;
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch { /* fallback below */ }
    return {
      playerId: this.sessionId,
      name: this.playerName,
      avatar: this.playerAvatar,
      gamesPlayed: 0,
      gamesWon: 0,
      gamesLost: 0,
      roundsWon: 0,
      tricksWon: 0,
      currentStreak: 0,
      bestStreak: 0,
      highestBidWon: 0,
      tournamentsWon: 0,
      points: 0,
      coins: parseInt(localStorage.getItem('28cards_coins') || '1000', 10) || 1000,
      achievements: [],
      dailyRewardDay: 0,
      lastDailyClaimDate: '',
      recentOpponents: [],
      updatedAt: Date.now()
    };
  }

  private async openProfileModal(): Promise<void> {
    const profile = await this.fetchProfile();
    this.modalManager.showProfileModal(profile, () => {
      document.getElementById('btn-header-multiplayer')?.click();
    });
  }

  private async openDailyRewardsModal(): Promise<void> {
    const profile = await this.fetchProfile();
    this.modalManager.showDailyRewardsModal(profile, async () => {
      const res = await fetch(`${getApiBaseUrl()}/api/daily-reward`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId: this.sessionId, name: this.playerName, avatar: this.playerAvatar })
      });
      const data = await res.json();
      if (!data.alreadyClaimed) {
        sound.playAchievement();
        if (typeof localStorage !== 'undefined' && data.profile?.coins) {
          localStorage.setItem('28cards_coins', String(data.profile.coins));
        }
      }
      return data;
    });
  }

  private async openLeaderboardModal(): Promise<void> {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/leaderboard`);
      const entries = res.ok ? await res.json() : [];
      this.modalManager.showLeaderboardModal(entries, this.sessionId);
    } catch {
      this.modalManager.showLeaderboardModal([], this.sessionId);
    }
  }

  private async recordProgressToServer(state: GameState, isMatchOver: boolean): Promise<void> {
    try {
      const myTeamId = state.players[this.mySeat]?.team ?? 0;
      const lastRes = state.roundResults[state.roundResults.length - 1];
      const roundWon = Boolean(
        lastRes && ((lastRes.biddingTeamId === myTeamId && lastRes.bidderSuccess) || (lastRes.biddingTeamId !== myTeamId && !lastRes.bidderSuccess))
      );
      const matchWon = isMatchOver && state.winnerTeamId === myTeamId;
      const myTricks = (state.completedTricks || []).filter(t => t.winnerSeat === this.mySeat).length;
      const bidWonAmount = lastRes && lastRes.bidderSeat === this.mySeat && lastRes.bidderSuccess ? lastRes.bidAmount : 0;
      const opponents = state.players
        .filter((p, idx) => idx !== this.mySeat && !p.isBot)
        .map(p => ({ name: p.name, avatar: p.avatar }));

      const res = await fetch(`${getApiBaseUrl()}/api/stats/record`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId: this.sessionId,
          name: this.playerName,
          avatar: this.playerAvatar,
          matchCompleted: isMatchOver,
          matchWon,
          roundWon: !isMatchOver && roundWon,
          bidWonAmount,
          tricksWonDelta: myTricks,
          coinsDelta: matchWon ? 1000 : (roundWon ? 350 : 100),
          difficulty: state.settings?.difficulty || this.difficulty,
          tournamentWon: Boolean(isMatchOver && matchWon && state.settings?.isTournament && state.settings?.tournamentStage === 3),
          opponents
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
          sound.playAchievement();
          const labelMap: Record<string, string> = {
            first_win: '🏆 First Victory',
            round_veteran: '🃏 Round Veteran',
            high_bidder: '🔥 Bid Master (20+)',
            perfect_28: '💎 Perfect 28',
            hot_streak_3: '⚡ Hot Streak (3)',
            trick_collector: '🎯 Trick Collector',
            hard_ai_slayer: '🧠 Hard Match Slayer',
            tournament_champ: '👑 Tournament Cup Champion'
          };
          const titles = data.newlyUnlocked.map((id: string) => labelMap[id] || id).join(', ');
          this.tableView.showPlayerTakeoverToast(`🏅 Achievement Unlocked: ${titles}!`, false);
        }
      }
    } catch { /* non-blocking */ }
  }

  private initNativeCapacitorFeatures(): void {
    if (!isNativeApp()) {
      return;
    }

    try {
      Promise.resolve(StatusBar.setStyle({ style: Style.Dark })).catch(() => { });
      Promise.resolve(StatusBar.setOverlaysWebView({ overlay: false })).catch(() => { });
      Promise.resolve(StatusBar.setBackgroundColor({ color: '#062B1A' })).catch(() => { });
    } catch (_) { }

    try {
      Promise.resolve(CapApp.addListener('backButton', () => {
        // 1. If compact avatar picker sheet is open, close it
        const avatarPicker = document.getElementById('avatar-picker-backdrop');
        if (avatarPicker && getComputedStyle(avatarPicker).display !== 'none') {
          avatarPicker.style.display = 'none';
          return;
        }
        // 2. If any modal is open, close/dismiss it
        const exitModal = document.getElementById('modal-exit-confirm');
        if (exitModal && !exitModal.classList.contains('hidden')) {
          exitModal.classList.add('hidden');
          return;
        }
        const openModal = document.querySelector('.modal-overlay:not(.hidden)');
        if (openModal) {
          openModal.classList.add('hidden');
          return;
        }
        // 3. If in active game match, prompt exit modal
        if (this.isGameStarted) {
          this.handleExitGame();
          return;
        }
        // 4. If in Stage 4 multiplayer setup, go back to Stage 3
        const mpSetup = document.getElementById('landing-stage-multiplayer');
        if (mpSetup && getComputedStyle(mpSetup).display !== 'none') {
          const backBtn = document.getElementById('btn-multiplayer-back');
          if (backBtn) {
            backBtn.click();
            return;
          }
        }
        // 5. If in Stage 3 player setup, go back to Stage 1 rules intro
        const stageSetup = document.getElementById('landing-stage-setup');
        if (stageSetup && getComputedStyle(stageSetup).display !== 'none') {
          const backBtn = document.getElementById('btn-back-to-rules');
          if (backBtn) {
            backBtn.click();
            return;
          }
        }
        // 6. Default: Minimize app cleanly
        CapApp.minimizeApp();
      })).catch(() => { });

      // Auto-reconnect WebSocket immediately when player returns from WhatsApp / background
      Promise.resolve(CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && this.isGameStarted) {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this.tableView.showConnectionBanner(true, '🔄 Reconnecting to table...');
            this.isReconnectingSession = true;
            this.connectWebSocket();
          } else {
            this.send({ type: 'PING' });
          }
        }
      })).catch(() => { });

      // Handle Android/iOS deep links (e.g., https://28count.gnanamai.com/?room=28XXXX or com.gnanamai.cards28://?room=28XXXX)
      Promise.resolve(CapApp.addListener('appUrlOpen', ({ url }) => {
        try {
          const parsed = new URL(url);
          const roomCode = parsed.searchParams.get('room');
          if (roomCode && roomCode.trim()) {
            const cleanCode = roomCode.trim().toUpperCase();
            this.launchGame({
              playerName: this.playerName || 'Player',
              avatar: this.playerAvatar || '🤠',
              mode: 'MULTIPLAYER',
              roomId: cleanCode,
              difficulty: this.difficulty
            });
          }
        } catch { /* ignore malformed URL */ }
      })).catch(() => { });
    } catch (_) { }
  }

  private showStartScreen(keepRoomPrefill: boolean = false): void {
    notifyCgGameplayStop();
    this.isGameStarted = false;
    this.isReconnectingSession = false;
    this.isCreateRoom = false;
    this.isPublicMatch = false;
    this.isInMatchmakingQueue = false;
    if (!keepRoomPrefill) {
      this.roomId = 'SOLO_ROOM';
      if (!isCrazyGamesBuild() && typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState({}, '', '/');
      }
    }
    this.clearActiveSession();
    document.body.classList.remove('game-playing');
    window.scrollTo(0, 0);
    this.tableView.resetTurnTransitions();
    this.tableView.showConnectionBanner(false);
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.state = null;
    this.lastTrickCount = 0;
    this.lastPhase = '';
    this.wasTrumpRevealed = false;
    this.startScreen.render(keepRoomPrefill ? this.roomId : 'SOLO_ROOM');
  }

  private connectWebSocket(): void {
    const wsUrl = getWsUrl();

    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }

    console.log('[28 Game] Connecting to', wsUrl);
    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      console.log('[28 Game] WebSocket connected!');
      this.tableView.showConnectionBanner(false);

      this.pingInterval = setInterval(() => {
        this.send({ type: 'PING' });
      }, 8000);

      if (this.isPublicMatch && this.roomId === 'PUBLIC_QUEUE' && !this.isReconnectingSession) {
        this.send({
          type: 'JOIN_PUBLIC_MATCH',
          playerName: this.playerName,
          avatar: this.playerAvatar,
          sessionId: this.sessionId,
          difficulty: this.difficulty
        });
      } else {
        const isSolo = !this.roomId || this.roomId === 'SOLO_ROOM' || this.roomId.startsWith('solo');
        this.send({
          type: 'JOIN_ROOM',
          roomId: this.roomId,
          playerName: this.playerName,
          seat: isSolo ? 0 : undefined,
          avatar: this.playerAvatar,
          startFresh: isSolo && !this.isReconnectingSession,
          createRoom: !isSolo && this.isCreateRoom && !this.isReconnectingSession,
          sessionId: this.sessionId,
          difficulty: this.difficulty,
          isPracticeMode: this.isPracticeMode,
          isTournament: this.isTournament,
          tournamentStage: this.tournamentStage,
          isPublicMatch: this.isPublicMatch
        });
      }
      this.isReconnectingSession = true;
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        this.handleServerMessage(msg);
      } catch (err) {
        console.error('Failed to parse WS msg:', err);
      }
    };

    this.ws.onclose = () => {
      if (this.pingInterval) {
        clearInterval(this.pingInterval);
        this.pingInterval = null;
      }
      if (!this.isGameStarted) return;
      console.log('[28 Game] Disconnected. Reconnecting in 2s...');
      this.tableView.showConnectionBanner(true);
      setTimeout(() => {
        if (this.isGameStarted) {
          this.connectWebSocket();
        }
      }, 2000);
    };
  }

  private send(payload: any): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private handleServerMessage(msg: any): void {
    switch (msg.type) {
      case 'WELCOME': {
        this.mySeat = msg.seat;
        this.isCreateRoom = false;
        this.isInMatchmakingQueue = false;
        if (msg.roomId) {
          this.roomId = msg.roomId;
          this.saveActiveSession();
          if (!this.isSolo && !isCrazyGamesBuild()) {
            window.history.replaceState({}, '', `/?room=${this.roomId}`);
          }
        }
        this.state = msg.state;
        sound.playCardDeal();
        this.renderState();
        this.checkModalTriggers();
        break;
      }

      case 'MATCHMAKING_STATUS': {
        const status = msg.status as 'waiting' | 'matched' | 'cancelled';
        if (status === 'cancelled') {
          this.isInMatchmakingQueue = false;
          this.showStartScreen();
          break;
        }
        this.isInMatchmakingQueue = status === 'waiting';
        this.tableView.renderQuickMatchQueueScreen({
          count: typeof msg.count === 'number' ? msg.count : 1,
          maxPlayers: typeof msg.maxPlayers === 'number' ? msg.maxPlayers : 4,
          players: Array.isArray(msg.players) ? msg.players : [],
          status: status === 'matched' ? 'matched' : 'waiting',
          message: msg.message,
          onCancel: () => this.handleCancelMatchmaking()
        });
        break;
      }

      case 'JOIN_STATUS': {
        const status = msg.status as 'pending' | 'accepted' | 'declined' | 'room_full';
        const roomId = msg.roomId || this.roomId;
        const message = msg.message || (
          status === 'room_full'
            ? 'Room is full. No seats are available.'
            : (status === 'declined' ? 'Your join request was declined by the host.' : 'Waiting for host approval...')
        );
        if (status !== 'accepted') {
          this.clearActiveSession();
          this.tableView.renderJoinStatusScreen({
            status,
            roomId,
            message,
            onBackHome: () => this.showStartScreen(),
            onRetryRequest: () => {
              this.send({
                type: 'JOIN_ROOM',
                roomId,
                playerName: this.playerName,
                avatar: this.playerAvatar,
                sessionId: this.sessionId,
                difficulty: this.difficulty
              });
            }
          });
        }
        break;
      }

      case 'ERROR': {
        const errMsg = msg.message || 'Action could not be completed.';
        if (this.isInMatchmakingQueue) {
          this.isInMatchmakingQueue = false;
          this.tableView.showPlayerTakeoverToast(errMsg);
          this.showStartScreen();
        } else if (this.state?.phase === 'LOBBY') {
          this.tableView.setLobbyAlert(errMsg);
        } else {
          this.tableView.showPlayerTakeoverToast(errMsg);
        }
        break;
      }

      case 'CHAT_MESSAGE': {
        const chatMsg = msg.message;
        if (chatMsg?.emoji) {
          sound.playEmojiPop();
          this.tableView.showEmojiBubble(chatMsg.senderSeat, chatMsg.emoji);
        }
        break;
      }

      case 'HINT_RESULT': {
        const hint = msg.hint as PlayHint | null;
        this.tableView.setHint(hint);
        break;
      }

      case 'PONG': {
        break;
      }

      case 'GAME_STATE': {
        const newState = msg.state as GameState;
        this.onStateUpdated(newState);
        break;
      }

      case 'PLAYER_LEFT_CHOICE': {
        const { seat, playerName, role } = msg;
        this.modalManager.showPlayerLeftDecisionModal({
          playerName,
          role: role || 'Player',
          onContinue: () => {
            sound.playClick();
            this.send({ type: 'PLAYER_LEFT_DECISION', choice: 'continue', seat });
          },
          onStop: () => {
            sound.playClick();
            this.send({ type: 'PLAYER_LEFT_DECISION', choice: 'stop', seat });
            this.showStartScreen();
          }
        });
        break;
      }

      case 'MATCH_STOPPED': {
        sound.playRoundLoss();
        this.tableView.showPlayerTakeoverToast(msg.message || 'Match stopped.');
        setTimeout(() => {
          this.showStartScreen();
        }, 1500);
        break;
      }
    }
  }

  private onStateUpdated(newState: GameState): void {
    // If there is an active prompt for a player who left, show decision modal
    if (newState.playerLeftPrompt && (!this.lastPlayerLeftPromptTime || this.lastPlayerLeftPromptTime !== newState.playerLeftPrompt.timestamp)) {
      this.lastPlayerLeftPromptTime = newState.playerLeftPrompt.timestamp;
      const prompt = newState.playerLeftPrompt;
      this.modalManager.showPlayerLeftDecisionModal({
        playerName: prompt.playerName,
        role: prompt.role || 'Player',
        onContinue: () => {
          sound.playClick();
          this.send({ type: 'PLAYER_LEFT_DECISION', choice: 'continue', seat: prompt.seat });
        },
        onStop: () => {
          sound.playClick();
          this.send({ type: 'PLAYER_LEFT_DECISION', choice: 'stop', seat: prompt.seat });
          this.showStartScreen();
        }
      });
    }
    // Detect audio events:
    if (this.state) {
      // 0. Cards dealt
      const oldHandCount = this.state.players[this.mySeat]?.hand?.length || 0;
      const newHandCount = newState.players[this.mySeat]?.hand?.length || 0;
      if (newHandCount > oldHandCount) {
        sound.playCardDeal();
      }

      // 1. Trump revealed: Show prominent announcement modal with full card & suit
      if (!this.wasTrumpRevealed && newState.trump.isRevealed) {
        this.wasTrumpRevealed = true;
        sound.playTrumpReveal();
        const revealerName = newState.trump.revealerSeat !== undefined
          ? newState.players[newState.trump.revealerSeat]?.name
          : undefined;
        this.modalManager.showTrumpRevealedAnnouncement(
          newState.trump.suit!,
          newState.trump.card,
          revealerName,
          newState.trump.revealedInTrick || newState.currentTrick.trickNumber
        );
      }

      // 2. Card played
      const oldCardCount = this.state.currentTrick.cards.length;
      const newCardCount = newState.currentTrick.cards.length;
      if (newCardCount > oldCardCount) {
        sound.playCardPlay();
      }

      // 3. Trick won
      if (newState.completedTricks.length > this.lastTrickCount) {
        this.lastTrickCount = newState.completedTricks.length;
        sound.playTrickWin();
      }

      // 4. Real human player joined multiplayer table or requested to join
      if (!this.isSolo) {
        if (newState.phase === 'LOBBY' && this.mySeat === (newState.hostSeat ?? 0)) {
          const oldPending = (this.state.pendingJoinRequests || []).filter(r => r.status === 'pending').length;
          const newPending = (newState.pendingJoinRequests || []).filter(r => r.status === 'pending').length;
          if (newPending > oldPending) {
            sound.playAchievement();
          }
        }
        for (let i = 0; i < 4; i++) {
          const oldP = this.state.players[i];
          const newP = newState.players[i];
          if (oldP && newP && oldP.isBot && !newP.isBot && i !== this.mySeat) {
            sound.playTrickWin();
            const role = i === ((this.mySeat + 2) % 4) ? 'your Partner' : (i === 1 ? 'East Opponent' : 'West Opponent');
            this.tableView.showPlayerJoinedNotification(newP.name, newP.avatar, role);
          }
        }
      }

      // 4b. Human player quit or timed out (not playing) -> Mention that in text, then only start playing with bot
      if (newState.statusNotification && newState.statusNotification.timestamp !== this.lastNotificationTimestamp) {
        this.lastNotificationTimestamp = newState.statusNotification.timestamp;
        sound.playClick();
        const reason = newState.statusNotification.reason;
        const customIcon = reason === 'double' ? '⚡' : (reason === 'redouble' ? '🔥' : undefined);
        this.tableView.showPlayerTakeoverToast(newState.statusNotification.message, true, customIcon);
      } else if (!this.isSolo) {
        for (let i = 0; i < 4; i++) {
          const oldP = this.state.players[i];
          const newP = newState.players[i];
          if (oldP && newP && !oldP.isBot && newP.isBot) {
            const role = i === ((this.mySeat + 2) % 4) ? 'Partner' : (i === 1 ? 'East Opponent' : (i === 3 ? 'West Opponent' : 'Host'));
            const reason = newP.isConnected === false ? 'has quit' : 'is not playing (timed out)';
            const msg = `${newP.name} (${role}) ${reason}. Auto-play is taking over...`;
            this.tableView.showPlayerTakeoverToast(msg);
          }
        }
      }

      // 5. Round / Match finished — audio + persistent stats/achievements recording
      if (this.lastPhase !== 'ROUND_RESOLVE' && newState.phase === 'ROUND_RESOLVE') {
        const lastRes = newState.roundResults[newState.roundResults.length - 1];
        if (lastRes) {
          const myTeamId = newState.players[this.mySeat]?.team ?? 0;
          const isMyTeamWinner = (lastRes.biddingTeamId === myTeamId && lastRes.bidderSuccess)
            || (lastRes.biddingTeamId !== myTeamId && !lastRes.bidderSuccess);
          if (isMyTeamWinner) sound.playRoundWin();
          else sound.playRoundLoss();

          const rKey = `${newState.roomId}_R${newState.roundNumber}`;
          if (this.recordedRoundKey !== rKey) {
            this.recordedRoundKey = rKey;
            this.recordProgressToServer(newState, false);
          }
        }
      }

      if (this.lastPhase !== 'MATCH_OVER' && newState.phase === 'MATCH_OVER') {
        const myTeamId = newState.players[this.mySeat]?.team ?? 0;
        if (newState.winnerTeamId === myTeamId) sound.playRoundWin();
        else sound.playRoundLoss();
        const mKey = `${newState.roomId}_M_${newState.roundNumber}`;
        if (this.recordedMatchKey !== mKey) {
          this.recordedMatchKey = mKey;
          this.recordProgressToServer(newState, true);
        }
      }
    } else {
      const initialHandCount = newState.players[this.mySeat]?.hand?.length || 0;
      if (initialHandCount > 0) {
        sound.playCardDeal();
      }
    }

    this.state = newState;
    this.lastPhase = newState.phase;
    this.wasTrumpRevealed = newState.trump.isRevealed;

    this.renderState();
    this.checkModalTriggers();

    // Auto-request playing hint when Hints / Practice Mode is ON during local player's trick turn
    if (this.hintsEnabled && newState.phase === 'PLAYING' && newState.currentTurnSeat === this.mySeat) {
      this.send({ type: 'REQUEST_HINT' });
    }
  }

  private renderState(): void {
    if (!this.state) return;
    this.tableView.render(this.state, this.mySeat);
    if (document.querySelector('.modal-scoreboard')) {
      this.modalManager.showScoreboardModal(this.state);
    }
  }

  private checkModalTriggers(): void {
    if (!this.state) return;

    // Reset biddingConcludedRound during BIDDING phase so conclusion modal triggers once per round
    if (this.state.phase === 'BIDDING') {
      this.biddingConcludedRound = -1;
    }

    // Ensure no stale bidding modal obscures the Double / Double of Double challenge UI
    if (this.state.phase === 'DOUBLE_CHALLENGE') {
      if (document.querySelector('.modal-bidding')) {
        this.modalManager.close();
      }
      return;
    }

    // 1. Trigger Bidding Modal if it's my turn to bid and bidding has commenced
    if (this.state.phase === 'BIDDING' && this.state.biddingTurnSeat === this.mySeat) {
      const isBiddingStarted = this.state.biddingStarted !== false || this.state.bidsHistory.length > 0;
      if (!isBiddingStarted) {
        return; // Wait until player clicks "Start Bidding"
      }
      this.modalManager.showBiddingModal(
        this.state,
        (amount) => {
          sound.playClick();
          this.send({ type: 'BID', isPass: false, amount });
        },
        () => {
          sound.playClick();
          this.send({ type: 'BID', isPass: true });
        },
        this.mySeat
      );
      return;
    }

    // 2. Trigger Bidding Concluded Modal in a dedicated modal page when entering TRUMP_SELECTION
    if (this.state.phase === 'TRUMP_SELECTION') {
      if (this.biddingConcludedRound !== this.state.roundNumber) {
        this.biddingConcludedRound = this.state.roundNumber;
        this.modalManager.showBiddingConcludedModal(
          this.state,
          this.mySeat,
          () => this.handleProceedTrump(),
          () => this.handleProceedTrump()
        );
      }
    }
  }

  private handleStartBidding(): void {
    if (!this.state) return;
    const hostSeat = this.state.hostSeat ?? 0;
    const isHost = this.isSolo || this.mySeat === hostSeat;
    if (!isHost) {
      console.warn('Only the host can start bidding!');
      return;
    }
    sound.playClick();
    this.state.biddingStarted = true;
    this.send({ type: 'START_BIDDING' });
    this.renderState();
    this.checkModalTriggers();
  }

  private handleProceedTrump(): void {
    if (!this.state || this.state.phase !== 'TRUMP_SELECTION') return;
    sound.playClick();
    if (this.state.currentTurnSeat === this.mySeat) {
      const myPlayer = this.state.players[this.mySeat];
      this.modalManager.showTrumpSelectionModal(myPlayer.hand, (suit, cardId) => {
        sound.playClick();
        this.send({ type: 'SELECT_TRUMP', suit, cardId });
      });
    } else {
      this.send({ type: 'PROCEED_TRUMP' });
    }
  }

  private handleNextBid(): void {
    if (!this.state || this.state.phase !== 'BIDDING') return;
    sound.playClick();
    if (this.state.biddingTurnSeat === this.mySeat) {
      // Re-trigger bidding modal on human turn if user clicked Next
      this.modalManager.showBiddingModal(
        this.state,
        (amount) => {
          sound.playClick();
          this.send({ type: 'BID', isPass: false, amount });
        },
        () => {
          sound.playClick();
          this.send({ type: 'BID', isPass: true });
        },
        this.mySeat
      );
    } else {
      this.send({ type: 'PROCEED_BID' });
    }
  }

  private handleCardClick(cardId: string): void {
    try {
      const cap = typeof window !== 'undefined' ? (window as any).Capacitor : null;
      if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
        Promise.resolve(Haptics.impact({ style: ImpactStyle.Light })).catch(() => { });
      } else if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(15);
      }
    } catch (_) { }
    this.send({ type: 'PLAY_CARD', cardId });
  }

  private handleAskTrump(): void {
    sound.playTrumpReveal();
    this.send({ type: 'ASK_REVEAL_TRUMP' });
  }

  private handleShowTrumpHelp(): void {
    sound.playClick();
    if (!this.state) return;
    this.modalManager.showTrumpStatusModal(this.state, this.mySeat, () => {
      this.handleAskTrump();
    });
  }

  private handleNextRound(): void {
    if (!this.state) return;
    const hostSeat = this.state.hostSeat ?? 0;
    const isHost = this.isSolo || this.mySeat === hostSeat;
    if (!isHost) {
      console.warn('Only the host can start the next round!');
      return;
    }
    sound.playClick();
    this.lastTrickCount = 0;
    this.wasTrumpRevealed = false;
    this.biddingConcludedRound = -1;
    this.send({ type: 'NEXT_ROUND' });
  }

  private handleRestartMatch(): void {
    if (!this.state) return;
    const hostSeat = this.state.hostSeat ?? 0;
    const isHost = this.isSolo || this.mySeat === hostSeat;
    if (!isHost) {
      console.warn('Only the host can restart the match!');
      return;
    }
    sound.playClick();
    this.biddingConcludedRound = -1;
    this.send({ type: 'RESTART_MATCH' });
  }

  private handleStartMatch(): void {
    if (!this.state) return;
    const hostSeat = this.state.hostSeat ?? 0;
    const isHost = this.isSolo || this.mySeat === hostSeat;
    if (!isHost) {
      console.warn('Only the host can start the match!');
      return;
    }
    sound.playClick();
    this.send({ type: 'START_MATCH' });
  }

  private initDepartureListeners(): void {
    if (typeof window === 'undefined') return;
    const notifyTransientDeparture = () => {
      if (this.isInMatchmakingQueue) {
        try {
          this.send({ type: 'LEAVE_MATCHMAKING' });
        } catch { /* ignore */ }
        return;
      }
      if (!this.isGameStarted || this.isSolo || !this.roomId || !this.sessionId) return;
      // Notify server immediately so waiting-room presence updates without waiting for TCP timeout
      // (explicit: false preserves the 20-second reconnect grace period for page refreshes / momentary drops)
      try {
        this.send({ type: 'LEAVE_ROOM', explicit: false });
      } catch { /* ignore */ }
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const url = `${getApiBaseUrl()}/api/rooms/leave`;
          const payload = JSON.stringify({
            roomId: this.roomId,
            sessionId: this.sessionId,
            explicit: false
          });
          navigator.sendBeacon(url, payload);
        }
      } catch { /* ignore */ }
    };

    window.addEventListener('pagehide', notifyTransientDeparture);
    window.addEventListener('beforeunload', notifyTransientDeparture);
  }

  private handleExitGame(): void {
    sound.playClick();
    this.modalManager.showExitConfirmModal(() => {
      sound.playClick();
      this.send({ type: 'LEAVE_ROOM', explicit: true });
      window.history.replaceState({}, '', '/');
      this.roomId = 'SOLO_ROOM';
      this.showStartScreen();
    });
  }

  private handleCancelRematch(): void {
    sound.playClick();
    this.send({ type: 'LEAVE_ROOM', explicit: true });
    window.history.replaceState({}, '', '/');
    this.roomId = 'SOLO_ROOM';
    this.showStartScreen();
  }

  private handleCancelMatchmaking(): void {
    sound.playClick();
    this.isInMatchmakingQueue = false;
    this.send({ type: 'LEAVE_MATCHMAKING' });
    this.showStartScreen();
  }

  private initHeaderButtons(): void {
    // Profile, Stats & Achievements
    document.getElementById('btn-header-profile')?.addEventListener('click', () => {
      sound.playClick();
      this.openProfileModal();
    });

    // Daily Rewards
    document.getElementById('btn-header-daily')?.addEventListener('click', () => {
      sound.playClick();
      this.openDailyRewardsModal();
    });

    // Global Leaderboard
    document.getElementById('btn-header-leaderboard')?.addEventListener('click', () => {
      sound.playClick();
      this.openLeaderboardModal();
    });

    // Exit table button
    const exitBtn = document.getElementById('btn-header-exit');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => {
        this.handleExitGame();
      });
    }

    // Audio toggle
    const audioBtn = document.getElementById('btn-header-audio');
    if (audioBtn) {
      audioBtn.textContent = sound.isMuted ? '🔇' : '🔊';
      audioBtn.addEventListener('click', () => {
        const isMuted = sound.toggleMute();
        audioBtn.textContent = isMuted ? '🔇' : '🔊';
      });
    }

    // Rules & Interactive Tutorial
    const rulesBtn = document.getElementById('btn-header-rules');
    if (rulesBtn) {
      rulesBtn.addEventListener('click', () => {
        sound.playClick();
        this.modalManager.showInteractiveTutorialModal(() => {
          this.launchGame({
            playerName: this.playerName || 'Player',
            avatar: this.playerAvatar || '🤠',
            mode: 'SOLO',
            roomId: `solo_prac_${Date.now().toString(36)}`,
            difficulty: 'easy',
            isPracticeMode: true
          });
        });
      });
    }

    // Scoreboard
    const scoresBtn = document.getElementById('btn-header-scoreboard');
    if (scoresBtn) {
      scoresBtn.addEventListener('click', () => {
        sound.playClick();
        if (this.state) this.modalManager.showScoreboardModal(this.state);
      });
    }

    // Multiplayer
    const mpBtn = document.getElementById('btn-header-multiplayer');
    if (mpBtn) {
      mpBtn.addEventListener('click', () => {
        sound.playClick();
        this.modalManager.showMultiplayerModal(
          () => {
            if (!this.isSolo && this.ws?.readyState === WebSocket.OPEN) {
              this.send({ type: 'LEAVE_ROOM', explicit: true });
            }
            const fallbackRoomId = `RM${Math.floor(1000 + Math.random() * 9000)}`;
            fetch(`${getApiBaseUrl()}/api/create-room`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ difficulty: this.difficulty }) })
              .then(r => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
              })
              .then(data => {
                this.launchGame({
                  playerName: this.playerName || 'Player',
                  avatar: this.playerAvatar || '🤠',
                  mode: 'MULTIPLAYER',
                  roomId: data?.roomId || fallbackRoomId,
                  difficulty: this.difficulty,
                  isCreateRoom: true
                });
              })
              .catch(() => {
                this.launchGame({
                  playerName: this.playerName || 'Player',
                  avatar: this.playerAvatar || '🤠',
                  mode: 'MULTIPLAYER',
                  roomId: fallbackRoomId,
                  difficulty: this.difficulty,
                  isCreateRoom: true
                });
              });
          },
          (code) => {
            if (!this.isSolo && this.ws?.readyState === WebSocket.OPEN) {
              this.send({ type: 'LEAVE_ROOM', explicit: true });
            }
            this.launchGame({
              playerName: this.playerName || 'Player',
              avatar: this.playerAvatar || '🤠',
              mode: 'MULTIPLAYER',
              roomId: code,
              difficulty: this.difficulty
            });
          }
        );
      });
    }

    // Table Settings Modal (Themes: Classic Green, Royal Green & Gold, Modern Blue; Anim Speed; Hints; Music)
    const themeBtn = document.getElementById('btn-header-theme');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        sound.playClick();
        this.openSettingsModal();
      });
    }
  }
}

// Bootstrap on DOM load
window.addEventListener('DOMContentLoaded', () => {
  const client = new TwentyEightClient();
  (window as any).app = client;
});

