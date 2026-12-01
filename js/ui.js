const UI_ICONS = {
  heartOutline: '<svg class="ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
  heartFilled: '<svg class="ui-icon-sm" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>',
  playLarge: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  playMini: '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>',
  list: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  extArrow: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>'
};

const UI = {
  extractTrack(rawItem) {
    if (!rawItem) return null;
    const candidate = rawItem.track || rawItem.item || rawItem;
    if (!candidate || !candidate.id || !candidate.name) return null;
    if (!candidate.uri || !candidate.uri.startsWith('spotify:track:')) return null;
    return candidate;
  },

  async renderTracks(rawItems, isWrapped = false, forceAllLiked = false) {
    const grid = document.getElementById('content-grid');
    const playAllBtn = document.getElementById('play-all-btn');
    grid.innerHTML = '';

    const normalizedTracks = rawItems
      .map(item => this.extractTrack(item))
      .filter(Boolean);

    if (normalizedTracks.length === 0) {
      playAllBtn.classList.add('hidden');
      grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 3rem 1rem; color: var(--text-secondary);">
          <p style="font-size: 1.05rem; font-weight: 600; color: #fff; margin-bottom: 6px;">No playable songs found here</p>
          <p style="font-size: 0.85rem;">Try a different search term or playlist.</p>
        </div>
      `;
      return;
    }

    playAllBtn.classList.remove('hidden');
    playAllBtn.onclick = () => PremiumPlayer.playQueue(normalizedTracks, 0);

    let likedMap = {};
    if (forceAllLiked) {
      normalizedTracks.forEach(t => (likedMap[t.id] = true));
    } else {
      for (let i = 0; i < normalizedTracks.length; i += 50) {
        const batch = normalizedTracks.slice(i, i + 50);
        const statuses = await SpotifyAPI.checkLikedTracks(batch.map(t => t.id));
        if (Array.isArray(statuses)) {
          batch.forEach((t, idx) => (likedMap[t.id] = statuses[idx]));
        }
      }
    }

    normalizedTracks.forEach((track, idx) => {
      const cover = track.album?.images?.[0]?.url || 'assets/logo.svg';
      const artists = track.artists?.map(a => a.name).join(', ') || 'Unknown Artist';
      const isLiked = Boolean(likedMap[track.id]);
      const spotifyUrl = track.external_urls?.spotify || '#';

      const card = document.createElement('div');
      card.className = 'track-card';
      card.innerHTML = `
        <div class="cover-wrapper">
          <span class="rank-tag">#${idx + 1}</span>
          <button class="like-btn ${isLiked ? 'liked' : ''}" title="${isLiked ? 'Remove from Liked Songs' : 'Save to Liked Songs'}">
            ${isLiked ? UI_ICONS.heartFilled : UI_ICONS.heartOutline}
          </button>
          <img src="${cover}" alt="${track.name}" loading="lazy" />
          <div class="preview-overlay" title="Play Full Song & Queue">
            <div class="play-circle">${UI_ICONS.playLarge}</div>
          </div>
        </div>
        <div class="track-title" title="${track.name}">${track.name}</div>
        <div class="track-artist" title="${artists}">${artists}</div>
        <div class="card-footer">
          <span class="badge-preview">${UI_ICONS.playMini} Play & Auto-Next</span>
          <a href="${spotifyUrl}" target="_blank" class="ext-link" onclick="event.stopPropagation()">Spotify ${UI_ICONS.extArrow}</a>
        </div>
      `;

      const likeBtn = card.querySelector('.like-btn');
      likeBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const currentlyLiked = likeBtn.classList.contains('liked');
        if (currentlyLiked) {
          likeBtn.classList.remove('liked');
          likeBtn.innerHTML = UI_ICONS.heartOutline;
          await SpotifyAPI.removeTrack(track.id);
        } else {
          likeBtn.classList.add('liked');
          likeBtn.innerHTML = UI_ICONS.heartFilled;
          await SpotifyAPI.saveTrack(track.id);
        }
      });

      card.addEventListener('click', () => {
        PremiumPlayer.playQueue(normalizedTracks, idx);
      });

      grid.appendChild(card);
    });
  },

  renderArtists(artists) {
    document.getElementById('play-all-btn').classList.add('hidden');
    const grid = document.getElementById('content-grid');
    grid.innerHTML = '';

    artists.forEach((artist, idx) => {
      const img = artist.images?.[0]?.url || 'assets/logo.svg';
      const genres = artist.genres?.slice(0, 2).join(', ') || 'Artist';

      const card = document.createElement('div');
      card.className = 'track-card';
      card.innerHTML = `
        <div class="cover-wrapper artist-cover">
          <span class="rank-tag">#${idx + 1}</span>
          <img src="${img}" alt="${artist.name}" loading="lazy" />
        </div>
        <div class="track-title" style="text-align:center;" title="${artist.name}">${artist.name}</div>
        <div class="track-artist" style="text-align:center; text-transform:capitalize;">${genres}</div>
        <div class="card-footer">
          <span class="badge-preview">Popularity: ${artist.popularity}%</span>
          <a href="${artist.external_urls.spotify}" target="_blank" class="ext-link">Profile ${UI_ICONS.extArrow}</a>
        </div>
      `;
      grid.appendChild(card);
    });
  },

  renderPlaylists(playlists, onSelectPlaylist) {
    document.getElementById('play-all-btn').classList.add('hidden');
    const grid = document.getElementById('content-grid');
    grid.innerHTML = '';

    playlists.forEach((playlist) => {
      if (!playlist) return;
      const img = playlist.images?.[0]?.url || 'assets/logo.svg';
      const owner = playlist.owner?.display_name || 'Spotify';
      const totalTracks = playlist.items?.total ?? playlist.tracks?.total ?? 0;

      const card = document.createElement('div');
      card.className = 'track-card playlist-card';
      card.innerHTML = `
        <div class="cover-wrapper">
          <span class="rank-tag">${totalTracks} Songs</span>
          <img src="${img}" alt="${playlist.name}" loading="lazy" />
          <div class="preview-overlay" title="View Songs">
            <div class="play-circle">${UI_ICONS.list}</div>
          </div>
        </div>
        <div class="track-title" title="${playlist.name}">${playlist.name}</div>
        <div class="track-artist">By ${owner}</div>
        <div class="card-footer">
          <span class="badge-preview">Open Playlist</span>
          <a href="${playlist.external_urls.spotify}" target="_blank" class="ext-link" onclick="event.stopPropagation()">Spotify ${UI_ICONS.extArrow}</a>
        </div>
      `;

      card.addEventListener('click', () => onSelectPlaylist(playlist));
      grid.appendChild(card);
    });
  }
};
