const ICONS = {
  play: '<svg class="ui-icon" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg class="ui-icon" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
};

const PremiumPlayer = {
  player: null,
  deviceId: null,
  isReady: false,
  isPaused: true,
  isShuffled: false,
  position: 0,
  duration: 0,
  progressTimer: null,
  originalQueue: [],
  currentQueue: [],
  currentIndex: 0,
  lastTrackUri: null,

  initSDK() {
    const sdkBadge = document.getElementById('sdk-status');
    const sdkText = document.getElementById('sdk-status-text');
    sdkBadge.classList.remove('hidden');

    this.setupMediaSession();

    const setupPlayer = () => {
      this.player = new Spotify.Player({
        name: 'SONGZ Web Player',
        getOAuthToken: async (cb) => {
          const token = await SpotifyAuth.getValidToken();
          cb(token);
        },
        volume: 0.8
      });

      this.player.addListener('ready', ({ device_id }) => {
        this.deviceId = device_id;
        this.isReady = true;
        if (sdkText) sdkText.textContent = 'Premium Player Ready';
        sdkBadge.classList.add('ready');
      });

      this.player.addListener('not_ready', () => {
        this.isReady = false;
        if (sdkText) sdkText.textContent = 'Player Offline';
        sdkBadge.classList.remove('ready');
      });

      this.player.addListener('authentication_error', ({ message }) => {
        if (sdkText) sdkText.textContent = 'Re-login Needed';
        console.error('SDK Auth Error:', message);
      });

      this.player.addListener('account_error', ({ message }) => {
        if (sdkText) sdkText.textContent = 'Premium Required';
        console.error('SDK Account Error:', message);
      });

      this.player.addListener('player_state_changed', (state) => {
        if (!state) return;
        const currentTrack = state.track_window.current_track;
        this.isPaused = state.paused;
        this.position = state.position;
        this.duration = state.duration;

        if (currentTrack?.uri) {
          this.lastTrackUri = currentTrack.uri;
          const foundIdx = this.currentQueue.findIndex(t => t.uri === currentTrack.uri);
          if (foundIdx !== -1) this.currentIndex = foundIdx;
        }

        const coverUrl = currentTrack.album.images[0]?.url || 'assets/logo.svg';
        const artistText = currentTrack.artists.map(a => a.name).join(', ');

        document.getElementById('player-bar').classList.remove('hidden');
        document.getElementById('player-cover').src = coverUrl;
        document.getElementById('player-title').textContent = currentTrack.name;
        document.getElementById('player-artist').textContent = artistText;
        document.getElementById('play-pause-btn').innerHTML = this.isPaused ? ICONS.play : ICONS.pause;
        document.getElementById('duration-time').textContent = this.formatTime(this.duration);
        this.updateProgressUI();

        this.updateMediaSession(
          currentTrack.name,
          artistText,
          currentTrack.album?.name || 'SONGZ',
          currentTrack.album?.images || []
        );

        if (
          state.paused &&
          state.position === 0 &&
          state.track_window.next_tracks.length === 0 &&
          this.currentQueue.length > 1 &&
          this.currentIndex + 1 < this.currentQueue.length
        ) {
          this.skipNext();
        }
      });

      this.player.connect();
    };

    if (window.Spotify) {
      setupPlayer();
    } else {
      window.onSpotifyWebPlaybackSDKReady = setupPlayer;
    }

    this.bindUIControls();
  },

  setupMediaSession() {
    if (!('mediaSession' in navigator)) return;

    const safeHandler = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (e) {
        // Ignore unsupported actions in older browsers
      }
    };

    // Register previous/next track handlers and explicitly clear 10s seek handlers
    safeHandler('play', () => {
      if (this.player) this.player.resume();
    });
    safeHandler('pause', () => {
      if (this.player) this.player.pause();
    });
    safeHandler('previoustrack', () => this.skipPrevious());
    safeHandler('nexttrack', () => this.skipNext());
    safeHandler('seekbackward', null);
    safeHandler('seekforward', null);
    safeHandler('seekto', (details) => {
      if (this.player && typeof details.seekTime === 'number') {
        const ms = Math.floor(details.seekTime * 1000);
        this.player.seek(ms);
        this.position = ms;
        this.updateProgressUI();
      }
    });
  },

  updateMediaSession(title, artist, album, images = []) {
    if (!('mediaSession' in navigator)) return;

    const artwork = images.length
      ? images.map(img => ({
          src: img.url,
          sizes: img.width ? `${img.width}x${img.height}` : '512x512',
          type: 'image/jpeg'
        }))
      : [{ src: 'assets/logo.svg', sizes: '512x512', type: 'image/svg+xml' }];

    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist,
      album,
      artwork
    });

    navigator.mediaSession.playbackState = this.isPaused ? 'paused' : 'playing';

    if ('setPositionState' in navigator.mediaSession && this.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: this.duration / 1000,
          playbackRate: 1,
          position: Math.min(this.position / 1000, this.duration / 1000)
        });
      } catch (e) {
        // Ignore transient state errors
      }
    }
  },

  bindUIControls() {
    const shuffleBtn = document.getElementById('shuffle-btn');
    const playPauseBtn = document.getElementById('play-pause-btn');
    const prevBtn = document.getElementById('prev-btn');
    const nextBtn = document.getElementById('next-btn');
    const progressBar = document.getElementById('progress-bar');
    const volumeSlider = document.getElementById('volume-slider');
    const closeBtn = document.getElementById('close-player-btn');

    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', () => this.toggleShuffle());
    }

    playPauseBtn.addEventListener('click', () => {
      if (this.player) this.player.togglePlay();
    });

    prevBtn.addEventListener('click', () => this.skipPrevious());
    nextBtn.addEventListener('click', () => this.skipNext());

    progressBar.addEventListener('click', (e) => {
      if (!this.player || !this.duration) return;
      const rect = progressBar.getBoundingClientRect();
      const clickPct = (e.clientX - rect.left) / rect.width;
      const seekMs = Math.floor(clickPct * this.duration);
      this.player.seek(seekMs);
      this.position = seekMs;
      this.updateProgressUI();
    });

    volumeSlider.addEventListener('input', (e) => {
      if (this.player) this.player.setVolume(parseFloat(e.target.value));
    });

    closeBtn.addEventListener('click', () => {
      if (this.player) this.player.pause();
      document.getElementById('player-bar').classList.add('hidden');
    });

    this.progressTimer = setInterval(() => {
      if (!this.isPaused && this.duration > 0) {
        this.position = Math.min(this.position + 500, this.duration);
        this.updateProgressUI();
      }
    }, 500);
  },

  buildShuffledQueue(tracks, pinnedTrack = null) {
    const others = pinnedTrack
      ? tracks.filter(t => t.uri !== pinnedTrack.uri)
      : [...tracks];

    for (let i = others.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [others[i], others[j]] = [others[j], others[i]];
    }

    return pinnedTrack ? [pinnedTrack, ...others] : others;
  },

  toggleShuffle() {
    this.isShuffled = !this.isShuffled;
    const shuffleBtn = document.getElementById('shuffle-btn');
    if (shuffleBtn) {
      shuffleBtn.classList.toggle('active', this.isShuffled);
      shuffleBtn.title = this.isShuffled ? 'Shuffle: On' : 'Shuffle: Off';
    }

    if (!this.originalQueue.length) return;

    const currentTrack = this.currentQueue[this.currentIndex];
    if (this.isShuffled) {
      this.currentQueue = this.buildShuffledQueue(this.originalQueue, currentTrack);
      this.currentIndex = 0;
    } else {
      this.currentQueue = [...this.originalQueue];
      const restoredIdx = currentTrack
        ? this.currentQueue.findIndex(t => t.uri === currentTrack.uri)
        : 0;
      this.currentIndex = restoredIdx !== -1 ? restoredIdx : 0;
    }
  },

  updateProgressUI() {
    if (!this.duration) return;
    const pct = (this.position / this.duration) * 100;
    document.getElementById('progress-fill').style.width = `${pct}%`;
    document.getElementById('current-time').textContent = this.formatTime(this.position);
  },

  formatTime(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  },

  async playQueue(tracks, startIndex = 0, keepCurrentOrder = false) {
    const playableTracks = tracks.filter(t => t && t.uri && t.uri.startsWith('spotify:track:'));
    if (!playableTracks.length) return;

    if (!this.isReady || !this.deviceId) {
      alert('Spotify Web Player is still connecting. Wait 2 seconds or sign out and log back in once to grant streaming permissions.');
      return;
    }

    const safeIndex = Math.max(0, Math.min(startIndex, playableTracks.length - 1));
    const chosenTrack = playableTracks[safeIndex];

    if (!keepCurrentOrder) {
      this.originalQueue = [...playableTracks];
      if (this.isShuffled) {
        this.currentQueue = this.buildShuffledQueue(this.originalQueue, chosenTrack);
        this.currentIndex = 0;
      } else {
        this.currentQueue = [...this.originalQueue];
        this.currentIndex = safeIndex;
      }
    } else {
      this.currentQueue = playableTracks;
      this.currentIndex = safeIndex;
    }

    const track = this.currentQueue[this.currentIndex];
    const artistText = track.artists.map(a => a.name).join(', ');

    await this.player.activateElement();

    document.getElementById('player-bar').classList.remove('hidden');
    document.getElementById('player-cover').src = track.album?.images?.[0]?.url || 'assets/logo.svg';
    document.getElementById('player-title').textContent = track.name;
    document.getElementById('player-artist').textContent = artistText;
    document.getElementById('play-pause-btn').innerHTML = ICONS.pause;

    this.updateMediaSession(
      track.name,
      artistText,
      track.album?.name || 'SONGZ',
      track.album?.images || []
    );

    const uris = this.currentQueue.map(t => t.uri);
    await SpotifyAPI.startSDKPlayback(this.deviceId, uris, this.currentIndex);
  },

  async skipNext() {
    if (!this.currentQueue.length) {
      if (this.player) await this.player.nextTrack();
      return;
    }
    const nextIdx = (this.currentIndex + 1) % this.currentQueue.length;
    await this.playQueue(this.currentQueue, nextIdx, true);
  },

  async skipPrevious() {
    if (this.position > 4000 && this.player) {
      await this.player.seek(0);
      this.position = 0;
      this.updateProgressUI();
      return;
    }
    if (!this.currentQueue.length) {
      if (this.player) await this.player.previousTrack();
      return;
    }
    const prevIdx = (this.currentIndex - 1 + this.currentQueue.length) % this.currentQueue.length;
    await this.playQueue(this.currentQueue, prevIdx, true);
  }
};
