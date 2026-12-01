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

  // Synced Lyrics State
  lyricsVisible: false,
  lyricsCache: {},
  parsedLyrics: [],
  activeLyricIndex: -1,
  lastLyricsKey: null,

  // Sleep Timer State
  sleepEndTime: null,
  sleepEndOfTrack: false,
  sleepInterval: null,
  userVolume: 0.8,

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

  /* ================= SYNCED LYRICS (LRCLIB) ================= */
  parseLrc(lrcText) {
    const lines = lrcText.split('\n');
    const regex = /^\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\](.*)$/;
    const parsed = [];

    for (const raw of lines) {
      const match = raw.trim().match(regex);
      if (!match) continue;
      const mins = parseInt(match[1], 10);
      const secs = parseFloat(match[2]);
      const text = match[3].trim();
      parsed.push({
        timeMs: Math.floor((mins * 60 + secs) * 1000),
        text: text || '• • •'
      });
    }
    return parsed;
  },

  async loadLyricsForTrack(title, primaryArtist, album, durationMs) {
    const cacheKey = `${title}::${primaryArtist}::${Math.round(durationMs / 1000)}`;
    if (cacheKey === this.lastLyricsKey) return;
    this.lastLyricsKey = cacheKey;
    this.activeLyricIndex = -1;

    const scrollBox = document.getElementById('np-lyrics-scroll');
    if (scrollBox) {
      scrollBox.innerHTML = '<p class="lyric-status">Loading lyrics...</p>';
    }

    if (this.lyricsCache[cacheKey]) {
      this.renderLyricsData(this.lyricsCache[cacheKey]);
      return;
    }

    try {
      const durationSec = Math.round(durationMs / 1000);
      const params = new URLSearchParams({
        track_name: title,
        artist_name: primaryArtist,
        album_name: album || '',
        duration: String(durationSec)
      });

      let res = await fetch(`https://lrclib.net/api/get?${params.toString()}`);
      let record = res.ok ? await res.json() : null;

      // Fallback search if exact duration match wasn't found
      if (!record) {
        const searchParams = new URLSearchParams({
          track_name: title,
          artist_name: primaryArtist
        });
        const searchRes = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`);
        if (searchRes.ok) {
          const list = await searchRes.json();
          if (Array.isArray(list) && list.length > 0) {
            record = list.find(item => item.syncedLyrics) || list[0];
          }
        }
      }

      const result = {
        synced: record?.syncedLyrics ? this.parseLrc(record.syncedLyrics) : [],
        plain: record?.plainLyrics || ''
      };

      this.lyricsCache[cacheKey] = result;
      this.renderLyricsData(result);
    } catch (e) {
      this.parsedLyrics = [];
      if (scrollBox) {
        scrollBox.innerHTML = '<p class="lyric-status">Could not load lyrics right now.</p>';
      }
    }
  },

  renderLyricsData(data) {
    const scrollBox = document.getElementById('np-lyrics-scroll');
    if (!scrollBox) return;
    scrollBox.innerHTML = '';

    if (data.synced && data.synced.length > 0) {
      this.parsedLyrics = data.synced;
      data.synced.forEach((line, idx) => {
        const p = document.createElement('p');
        p.className = 'lyric-line';
        p.dataset.index = idx;
        p.textContent = line.text;
        p.title = `Jump to ${this.formatTime(line.timeMs)}`;
        p.addEventListener('click', () => {
          if (this.player) {
            this.player.seek(line.timeMs);
            this.position = line.timeMs;
            this.updateProgressUI();
          }
        });
        scrollBox.appendChild(p);
      });
      this.syncActiveLyricLine();
    } else if (data.plain) {
      this.parsedLyrics = [];
      data.plain.split('\n').forEach((lineText) => {
        const p = document.createElement('p');
        p.className = 'lyric-line plain-line';
        p.textContent = lineText.trim() || ' ';
        scrollBox.appendChild(p);
      });
    } else {
      this.parsedLyrics = [];
      scrollBox.innerHTML = '<p class="lyric-status">No lyrics available for this track.</p>';
    }
  },

  syncActiveLyricLine() {
    if (!this.parsedLyrics.length) return;
    let newIdx = -1;
    for (let i = this.parsedLyrics.length - 1; i >= 0; i--) {
      if (this.position + 250 >= this.parsedLyrics[i].timeMs) {
        newIdx = i;
        break;
      }
    }

    if (newIdx !== this.activeLyricIndex) {
      this.activeLyricIndex = newIdx;
      const scrollBox = document.getElementById('np-lyrics-scroll');
      if (!scrollBox) return;

      const lines = scrollBox.querySelectorAll('.lyric-line');
      lines.forEach((el, i) => {
        el.classList.toggle('active', i === newIdx);
      });

      if (newIdx >= 0 && lines[newIdx] && this.lyricsVisible) {
        lines[newIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  },

  toggleLyricsView() {
    this.lyricsVisible = !this.lyricsVisible;
    const artWrap = document.getElementById('np-artwork-wrap');
    const lyricsWrap = document.getElementById('np-lyrics-wrap');
    const lyricsBtn = document.getElementById('np-lyrics-btn');

    if (artWrap && lyricsWrap) {
      artWrap.classList.toggle('hidden', this.lyricsVisible);
      lyricsWrap.classList.toggle('hidden', !this.lyricsVisible);
    }
    if (lyricsBtn) {
      lyricsBtn.classList.toggle('active', this.lyricsVisible);
    }
    if (this.lyricsVisible) {
      this.activeLyricIndex = -1;
      this.syncActiveLyricLine();
    }
  },

  /* ================= SLEEP TIMER & AUTO-FADE ================= */
  startSleepTimer(mode) {
    this.cancelSleepTimer();
    const pillBtn = document.getElementById('sleep-timer-btn');
    const npSleepBtn = document.getElementById('np-sleep-btn');
    const label = document.getElementById('sleep-countdown-label');
    const cancelBtn = document.getElementById('sleep-cancel-btn');
    const statusDesc = document.getElementById('sleep-status-desc');

    if (pillBtn) pillBtn.classList.add('active');
    if (npSleepBtn) npSleepBtn.classList.add('active');
    if (cancelBtn) cancelBtn.classList.remove('hidden');

    if (mode === 'eot') {
      this.sleepEndOfTrack = true;
      if (label) {
        label.textContent = 'End of Track';
        label.classList.remove('hidden');
      }
      if (statusDesc) {
        statusDesc.textContent = 'Playback will pause automatically at the end of this song.';
      }
      return;
    }

    const minutes = parseInt(mode, 10);
    this.sleepEndTime = Date.now() + minutes * 60 * 1000;

    const tickSleep = async () => {
      const remainingMs = this.sleepEndTime - Date.now();
      if (remainingMs <= 0) {
        if (this.player) {
          await this.player.pause();
          await this.player.setVolume(this.userVolume);
        }
        this.syncSilentAnchor(false);
        this.cancelSleepTimer();
        return;
      }

      // Smooth 10-second volume fade-out before pausing
      if (remainingMs <= 10000 && this.player && !this.isPaused) {
        const factor = Math.max(0.02, remainingMs / 10000);
        this.player.setVolume(this.userVolume * factor);
      }

      const totalSec = Math.ceil(remainingMs / 1000);
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      const formatted = `${m}:${s < 10 ? '0' : ''}${s}`;

      if (label) {
        label.textContent = formatted;
        label.classList.remove('hidden');
      }
      if (statusDesc) {
        statusDesc.textContent = `Sleeping in ${formatted} — volume will fade out smoothly.`;
      }
    };

    tickSleep();
    this.sleepInterval = setInterval(tickSleep, 500);
  },

  cancelSleepTimer() {
    if (this.sleepInterval) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    this.sleepEndTime = null;
    this.sleepEndOfTrack = false;

    const pillBtn = document.getElementById('sleep-timer-btn');
    const npSleepBtn = document.getElementById('np-sleep-btn');
    const label = document.getElementById('sleep-countdown-label');
    const cancelBtn = document.getElementById('sleep-cancel-btn');
    const statusDesc = document.getElementById('sleep-status-desc');

    if (pillBtn) pillBtn.classList.remove('active');
    if (npSleepBtn) npSleepBtn.classList.remove('active');
    if (label) label.classList.add('hidden');
    if (cancelBtn) cancelBtn.classList.add('hidden');
    if (statusDesc) {
      statusDesc.textContent = 'Audio will gently fade out and pause when the timer ends.';
    }
    if (this.player) {
      this.player.setVolume(this.userVolume);
    }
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
        volume: this.userVolume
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
        const prevUri = this.lastTrackUri;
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
        const primaryArtist = currentTrack.artists[0]?.name || '';
        const albumName = currentTrack.album?.name || 'SONGZ Archive';

        this.syncTrackDisplay(currentTrack.name, artistText, albumName, coverUrl);
        this.applyAmbientColor(coverUrl);
        this.updateProgressUI();
        this.syncSilentAnchor(!this.isPaused);
        this.loadLyricsForTrack(currentTrack.name, primaryArtist, albumName, this.duration);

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

        // Handle end-of-track stop if "End of Current Track" sleep timer is active
        const trackEnded =
          state.paused &&
          state.position === 0 &&
          state.track_window.next_tracks.length === 0;

        if (trackEnded && this.sleepEndOfTrack) {
          this.cancelSleepTimer();
          this.syncSilentAnchor(false);
          return;
        }

        if (
          trackEnded &&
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
    const npLyricsBtn = document.getElementById('np-lyrics-btn');
    const npSleepBtn = document.getElementById('np-sleep-btn');
    const npShuffleBtn = document.getElementById('np-shuffle-btn');
    const npPrevBtn = document.getElementById('np-prev-btn');
    const npPlayPauseBtn = document.getElementById('np-play-pause-btn');
    const npNextBtn = document.getElementById('np-next-btn');
    const npProgressBar = document.getElementById('np-progress-bar');

    // Sleep Timer Modal Elements
    const sleepTimerBtn = document.getElementById('sleep-timer-btn');
    const sleepModal = document.getElementById('sleep-modal');
    const closeSleepBtn = document.getElementById('close-sleep-btn');
    const sleepCancelBtn = document.getElementById('sleep-cancel-btn');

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
        if (this.lyricsVisible) this.syncActiveLyricLine();
      });
    }
    if (npCollapseBtn && npOverlay) {
      npCollapseBtn.addEventListener('click', () => {
        npOverlay.classList.add('hidden');
      });
    }
    if (npLyricsBtn) {
      npLyricsBtn.addEventListener('click', () => this.toggleLyricsView());
    }

    // Sleep Timer Controls
    const openSleepModal = () => sleepModal && sleepModal.classList.remove('hidden');
    if (sleepTimerBtn) sleepTimerBtn.addEventListener('click', openSleepModal);
    if (npSleepBtn) npSleepBtn.addEventListener('click', openSleepModal);
    if (closeSleepBtn && sleepModal) {
      closeSleepBtn.addEventListener('click', () => sleepModal.classList.add('hidden'));
    }

    document.querySelectorAll('.sleep-option-btn[data-minutes]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.startSleepTimer(btn.dataset.minutes);
        if (sleepModal) sleepModal.classList.add('hidden');
      });
    });

    if (sleepCancelBtn) {
      sleepCancelBtn.addEventListener('click', () => {
        this.cancelSleepTimer();
        if (sleepModal) sleepModal.classList.add('hidden');
      });
    }

    volumeSlider.addEventListener('input', (e) => {
      this.userVolume = parseFloat(e.target.value);
      if (this.player) this.player.setVolume(this.userVolume);
    });

    closeBtn.addEventListener('click', () => {
      if (this.player) this.player.pause();
      this.syncSilentAnchor(false);
      document.getElementById('player-bar').classList.add('hidden');
      if (npOverlay) npOverlay.classList.add('hidden');
    });

    this.progressTimer = setInterval(() => {
      if (!this.isPaused && this.duration > 0) {
        this.position = Math.min(this.position + 300, this.duration);
        this.updateProgressUI();
      }
    }, 300);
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

    this.syncActiveLyricLine();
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
    const primaryArtist = track.artists[0]?.name || '';
    const coverUrl = track.album?.images?.[0]?.url || 'assets/logo.svg';
    const albumName = track.album?.name || 'SONGZ Archive';

    await this.player.activateElement();

    this.syncTrackDisplay(track.name, artistText, albumName, coverUrl);
    this.applyAmbientColor(coverUrl);
    this.loadLyricsForTrack(track.name, primaryArtist, albumName, track.duration_ms || 0);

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
