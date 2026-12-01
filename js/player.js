const ICONS = {
  play: '<svg class="ui-icon" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pause: '<svg class="ui-icon" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
  playLarge: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  pauseLarge: '<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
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
  lastColorUrl: null,
  silentAudio: null,

  createSilentWavUrl(seconds = 10) {
    const sampleRate = 8000;
    const numSamples = sampleRate * seconds;
    const buffer = new ArrayBuffer(44 + numSamples);
    const view = new DataView(buffer);

    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples, true);

    new Uint8Array(buffer, 44).fill(128);

    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  },

  initSilentAudioAnchor() {
    if (this.silentAudio) return;
    const audio = new Audio(this.createSilentWavUrl(10));
    audio.loop = true;
    audio.volume = 1.0;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');

    audio.addEventListener('playing', () => {
      this.setupMediaSession();
      const currentTrack = this.currentQueue[this.currentIndex];
      if (currentTrack) {
        this.updateMediaSession(
          currentTrack.name,
          currentTrack.artists.map(a => a.name).join(', '),
          currentTrack.album?.name || 'SONGZ',
          currentTrack.album?.images || []
        );
      }
    });

    this.silentAudio = audio;
  },

  syncSilentAnchor(shouldPlay) {
    this.initSilentAudioAnchor();
    if (shouldPlay) {
      if (this.silentAudio.paused) {
        this.silentAudio.play().catch(() => {});
      }
    } else {
      if (!this.silentAudio.paused) {
        this.silentAudio.pause();
      }
    }
  },

  applyAmbientColor(imageUrl) {
    if (!imageUrl || imageUrl === this.lastColorUrl) return;
    this.lastColorUrl = imageUrl;

    const applyRgb = (r, g, b) => {
      const bgGlow = document.getElementById('bg-glow');
      const npAmbient = document.getElementById('np-ambient-bg');
      document.documentElement.style.setProperty('--player-accent', `rgb(${r}, ${g}, ${b})`);

      if (bgGlow) {
        bgGlow.style.background = `radial-gradient(circle, rgba(${r}, ${g}, ${b}, 0.34) 0%, transparent 70%)`;
      }
      if (npAmbient) {
        npAmbient.style.background = `radial-gradient(circle at 50% 28%, rgba(${r}, ${g}, ${b}, 0.55) 0%, rgba(6, 6, 9, 0.97) 70%)`;
      }
    };

    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 24;
        canvas.height = 24;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 24, 24);
        const data = ctx.getImageData(0, 0, 24, 24).data;

        let rTotal = 0;
        let gTotal = 0;
        let bTotal = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const brightness = (r + g + b) / 3;
          // Skip near-black and blown-out white pixels for richer color
          if (brightness > 25 && brightness < 235) {
            rTotal += r;
            gTotal += g;
            bTotal += b;
            count++;
          }
        }

        if (count > 0) {
          applyRgb(
            Math.round(rTotal / count),
            Math.round(gTotal / count),
            Math.round(bTotal / count)
          );
        } else {
          applyRgb(123, 44, 191);
        }
      } catch (e) {
        applyRgb(123, 44, 191);
      }
    };
    img.onerror = () => applyRgb(123, 44, 191);
    img.src = imageUrl;
  },

  initSDK() {
    const sdkBadge = document.getElementById('sdk-status');
    const sdkText = document.getElementById('sdk-status-text');
    sdkBadge.classList.remove('hidden');

    this.initSilentAudioAnchor();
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
        const albumName = currentTrack.album?.name || 'SONGZ Archive';

        this.syncTrackDisplay(currentTrack.name, artistText, albumName, coverUrl);
        this.applyAmbientColor(coverUrl);
        this.updateProgressUI();
        this.syncSilentAnchor(!this.isPaused);

        [150, 600].forEach((delay) => {
          setTimeout(() => {
            this.setupMediaSession();
            this.updateMediaSession(
              currentTrack.name,
              artistText,
              albumName,
              currentTrack.album?.images || []
            );
          }, delay);
        });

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

  syncTrackDisplay(title, artist, album, coverUrl) {
    document.getElementById('player-bar').classList.remove('hidden');
    document.getElementById('player-cover').src = coverUrl;
    document.getElementById('player-title').textContent = title;
    document.getElementById('player-artist').textContent = artist;
    document.getElementById('play-pause-btn').innerHTML = this.isPaused ? ICONS.play : ICONS.pause;
    document.getElementById('duration-time').textContent = this.formatTime(this.duration);

    const npCover = document.getElementById('np-cover');
    if (npCover) {
      npCover.src = coverUrl;
      document.getElementById('np-title').textContent = title;
      document.getElementById('np-artist').textContent = artist;
      document.getElementById('np-album-name').textContent = album;
      document.getElementById('np-play-pause-btn').innerHTML = this.isPaused ? ICONS.playLarge : ICONS.pauseLarge;
      document.getElementById('np-duration-time').textContent = this.formatTime(this.duration);
    }
  },

  setupMediaSession() {
    if (!('mediaSession' in navigator)) return;

    const safeHandler = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (e) {}
    };

    safeHandler('play', () => {
      if (this.player) this.player.resume();
      this.syncSilentAnchor(true);
    });
    safeHandler('pause', () => {
      if (this.player) this.player.pause();
      this.syncSilentAnchor(false);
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
      } catch (e) {}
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

    // Now Playing Overlay Elements
    const trackTrigger = document.getElementById('player-track-trigger');
    const npOverlay = document.getElementById('now-playing-overlay');
    const npCollapseBtn = document.getElementById('np-collapse-btn');
    const npShuffleBtn = document.getElementById('np-shuffle-btn');
    const npPrevBtn = document.getElementById('np-prev-btn');
    const npPlayPauseBtn = document.getElementById('np-play-pause-btn');
    const npNextBtn = document.getElementById('np-next-btn');
    const npProgressBar = document.getElementById('np-progress-bar');

    const handleSeek = (barEl, e) => {
      if (!this.player || !this.duration) return;
      const rect = barEl.getBoundingClientRect();
      const clickPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const seekMs = Math.floor(clickPct * this.duration);
      this.player.seek(seekMs);
      this.position = seekMs;
      this.updateProgressUI();
    };

    if (shuffleBtn) shuffleBtn.addEventListener('click', () => this.toggleShuffle());
    if (npShuffleBtn) npShuffleBtn.addEventListener('click', () => this.toggleShuffle());

    playPauseBtn.addEventListener('click', () => {
      if (this.player) this.player.togglePlay();
    });
    if (npPlayPauseBtn) {
      npPlayPauseBtn.addEventListener('click', () => {
        if (this.player) this.player.togglePlay();
      });
    }

    prevBtn.addEventListener('click', () => this.skipPrevious());
    nextBtn.addEventListener('click', () => this.skipNext());
    if (npPrevBtn) npPrevBtn.addEventListener('click', () => this.skipPrevious());
    if (npNextBtn) npNextBtn.addEventListener('click', () => this.skipNext());

    progressBar.addEventListener('click', (e) => handleSeek(progressBar, e));
    if (npProgressBar) npProgressBar.addEventListener('click', (e) => handleSeek(npProgressBar, e));

    if (trackTrigger && npOverlay) {
      trackTrigger.addEventListener('click', () => {
        npOverlay.classList.remove('hidden');
      });
    }
    if (npCollapseBtn && npOverlay) {
      npCollapseBtn.addEventListener('click', () => {
        npOverlay.classList.add('hidden');
      });
    }

    volumeSlider.addEventListener('input', (e) => {
      if (this.player) this.player.setVolume(parseFloat(e.target.value));
    });

    closeBtn.addEventListener('click', () => {
      if (this.player) this.player.pause();
      this.syncSilentAnchor(false);
      document.getElementById('player-bar').classList.add('hidden');
      if (npOverlay) npOverlay.classList.add('hidden');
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
    ['shuffle-btn', 'np-shuffle-btn'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) {
        btn.classList.toggle('active', this.isShuffled);
        btn.title = this.isShuffled ? 'Shuffle: On' : 'Shuffle: Off';
      }
    });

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
    const formattedPos = this.formatTime(this.position);

    document.getElementById('progress-fill').style.width = `${pct}%`;
    document.getElementById('current-time').textContent = formattedPos;

    const npFill = document.getElementById('np-progress-fill');
    if (npFill) {
      npFill.style.width = `${pct}%`;
      document.getElementById('np-current-time').textContent = formattedPos;
    }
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

    this.syncSilentAnchor(true);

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
    const coverUrl = track.album?.images?.[0]?.url || 'assets/logo.svg';
    const albumName = track.album?.name || 'SONGZ Archive';

    await this.player.activateElement();

    this.syncTrackDisplay(track.name, artistText, albumName, coverUrl);
    this.applyAmbientColor(coverUrl);

    this.setupMediaSession();
    this.updateMediaSession(
      track.name,
      artistText,
      albumName,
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
