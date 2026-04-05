/* ── hugify — app.js ──────────────────────────────────────────── */
const API = '';

// ── State ──────────────────────────────────────────────────────────
const state = {
  currentTrack: null,
  analysis: null,
  images: [],
  imageQueue: [],
  bgIndex: 0,
  imageInterval: null,
  analysisInterval: null,
  searchTimeout: null,
  isAnalysing: false
};

// ── DOM refs ───────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const searchInput   = $('search-input');
const searchResults = $('search-results');
const searchSpinner = $('search-spinner');
const trackName     = $('track-name');
const trackArtist   = $('track-artist');
const trackAlbum    = $('track-album');
const albumArt      = $('album-art');
const albumGlow     = $('album-glow');
const vibeTag       = $('vibe-tag');
const moodText      = $('mood-text');
const ytIframe      = $('yt-iframe');
const featuresPanel = $('features-panel');
const featuresGrid  = $('features-grid');
const imageStrip    = $('image-strip');
const vibeStatus    = $('vibe-status');
const vibeStatusTxt = $('vibe-status-text');
const photoCredit   = $('photo-credit');
const colorTint     = $('color-tint');
const bgSlides      = [$('bg-0'), $('bg-1'), $('bg-2')];

// ── Search ─────────────────────────────────────────────────────────
searchInput.addEventListener('input', () => {
  clearTimeout(state.searchTimeout);
  const q = searchInput.value.trim();
  if (!q) { hideResults(); return; }
  state.searchTimeout = setTimeout(() => doSearch(q), 420);
});

searchInput.addEventListener('keydown', e => {
  if (e.key === 'Escape') { hideResults(); searchInput.blur(); }
});

document.addEventListener('click', e => {
  if (!e.target.closest('.search-zone')) hideResults();
});

async function doSearch(q) {
  searchSpinner.classList.add('active');
  try {
    const res = await fetch(`${API}/api/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    renderResults(data.tracks || []);
  } catch (err) {
    console.error('Search error:', err);
  } finally {
    searchSpinner.classList.remove('active');
  }
}

function renderResults(tracks) {
  if (!tracks.length) { hideResults(); return; }

  searchResults.innerHTML = tracks.map(t => {
    const id     = esc(t.id || '');
    const name   = esc(t.name || '');
    const artist = esc(t.artist || '');
    const album  = esc(t.album || '');
    const art    = esc(t.albumArt || '');
    const genre  = esc(t.genre || '');
    return `
      <div class="result-item" data-id="${id}" data-name="${name}" data-artist="${artist}" data-album="${album}" data-art="${art}" data-genre="${genre}">
        <img class="result-thumb" src="${art}" alt="${name}" onerror="this.style.background='rgba(255,255,255,0.1)'" />
        <div class="result-info">
          <p class="result-name">${name}</p>
          <p class="result-artist">${artist}</p>
        </div>
        <span class="result-play">▶</span>
      </div>`;
  }).join('');

  searchResults.classList.remove('hidden');

  searchResults.querySelectorAll('.result-item').forEach(el => {
    el.addEventListener('click', () => {
      const { id, name, artist, album, art, genre } = el.dataset;
      loadTrack(id, name, artist, album, art, genre);
      hideResults();
      searchInput.value = '';
    });
  });
}

function hideResults() {
  searchResults.classList.add('hidden');
  searchResults.innerHTML = '';
}

// ── Load Track ─────────────────────────────────────────────────────
async function loadTrack(id, name, artist, album, art, genre) {
  clearInterval(state.imageInterval);
  clearInterval(state.analysisInterval);

  state.currentTrack = { id, name, artist, album, art, genre };

  // Update UI immediately
  trackName.textContent  = name;
  trackArtist.textContent = artist;
  trackAlbum.textContent  = album || '';
  albumArt.src = art;
  vibeTag.textContent  = '';
  moodText.textContent = '';
  albumGlow.style.opacity = '0';
  featuresPanel.classList.add('hidden');

  showVibeStatus('finding the vibe...');

  // Album art glow
  if (art) {
    getImageAvgColor(art).then(color => {
      albumGlow.style.background = color;
      albumGlow.style.opacity = '0.7';
    });
  }

  // YouTube + vibe in parallel
  Promise.allSettled([
    fetch(`${API}/api/youtube?song=${encodeURIComponent(name)}&artist=${encodeURIComponent(artist)}`).then(r => r.json())
  ]).then(([ytResult]) => {
    if (ytResult.status === 'fulfilled' && ytResult.value.videoId) {
      ytIframe.src = `https://www.youtube.com/embed/${ytResult.value.videoId}?autoplay=1&rel=0&modestbranding=1`;
    }
  });

  // Groq vibe analysis
  await analyseVibe();

  // Re-analyse every 30s to refresh visuals
  state.analysisInterval = setInterval(() => {
    if (state.currentTrack) analyseVibe();
  }, 30000);
}

// ── Vibe Analysis ──────────────────────────────────────────────────
async function analyseVibe() {
  if (state.isAnalysing || !state.currentTrack) return;
  state.isAnalysing = true;
  showVibeStatus('analysing vibe...');

  try {
    const res = await fetch(`${API}/api/analyse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        song:   state.currentTrack.name,
        artist: state.currentTrack.artist,
        album:  state.currentTrack.album,
        genre:  state.currentTrack.genre
      })
    });

    const analysis = await res.json();
    state.analysis = analysis;

    vibeTag.textContent  = analysis.vibe  || '';
    moodText.textContent = analysis.mood  || '';

    if (analysis.palette?.length >= 2) applyPalette(analysis.palette);

    await fetchAndQueueImages(analysis.queries || []);
    startImageCycle();
    hideVibeStatus();

  } catch (err) {
    console.error('Analysis error:', err);
    hideVibeStatus();
  } finally {
    state.isAnalysing = false;
  }
}

// ── Fetch + Queue Images ───────────────────────────────────────────
async function fetchAndQueueImages(queries) {
  showVibeStatus('curating visuals...');
  const allImages = [];

  await Promise.allSettled(queries.map(async q => {
    try {
      const res  = await fetch(`${API}/api/images?query=${encodeURIComponent(q)}&count=2`);
      const data = await res.json();
      if (data.images) allImages.push(...data.images);
    } catch (e) { /* skip */ }
  }));

  state.imageQueue = shuffle(allImages);
  renderImageStrip(state.imageQueue.slice(0, 5));

  if (state.imageQueue[0]) {
    setBackground(state.imageQueue[0].url, 0);
    state.bgIndex = 0;
    if (state.imageQueue[0].photographer)
      photoCredit.textContent = `photo by ${state.imageQueue[0].photographer} · unsplash`;
  }
}

// ── Background Cycle ───────────────────────────────────────────────
function startImageCycle() {
  clearInterval(state.imageInterval);
  let idx = 0;
  state.imageInterval = setInterval(() => {
    if (!state.imageQueue.length) return;
    idx = (idx + 1) % state.imageQueue.length;
    const img    = state.imageQueue[idx];
    const bgIdx  = (state.bgIndex + 1) % 3;
    setBackground(img.url, bgIdx);
    state.bgIndex = bgIdx;
    if (img.photographer)
      photoCredit.textContent = `photo by ${img.photographer} · unsplash`;
  }, 3500);
}

function setBackground(url, slotIndex) {
  const slide = bgSlides[slotIndex];
  if (!slide) return;
  slide.style.backgroundImage = `url(${url})`;
  bgSlides.forEach(s => s.classList.remove('active'));
  slide.classList.add('active');
}

// ── Palette ────────────────────────────────────────────────────────
function applyPalette(palette) {
  const [p1, p2, p3] = palette;
  colorTint.style.background =
    `linear-gradient(135deg, ${hexToRgba(p1,0.28)} 0%, ${hexToRgba(p2||p1,0.08)} 50%, ${hexToRgba(p3||p1,0.32)} 100%)`;
}

function hexToRgba(hex, alpha) {
  if (!hex || hex.length < 7) return `rgba(0,0,0,${alpha})`;
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${alpha})`;
}

// ── Image Strip ────────────────────────────────────────────────────
function renderImageStrip(images) {
  imageStrip.innerHTML = images.map((img, i) => `
    <img class="strip-img" src="${img.url}" alt="${esc(img.alt||'vibe')}" loading="lazy" style="animation-delay:${i*0.08}s" />
  `).join('');

  imageStrip.querySelectorAll('.strip-img').forEach((el, i) => {
    el.addEventListener('click', () => {
      const bgIdx = (state.bgIndex + 1) % 3;
      setBackground(images[i].url, bgIdx);
      state.bgIndex = bgIdx;
    });
  });
}

// ── Status chip ────────────────────────────────────────────────────
function showVibeStatus(msg) {
  vibeStatusTxt.textContent = msg;
  vibeStatus.classList.remove('hidden');
}

function hideVibeStatus() {
  setTimeout(() => vibeStatus.classList.add('hidden'), 2200);
}

// ── Utilities ──────────────────────────────────────────────────────
function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length-1; i > 0; i--) {
    const j = Math.floor(Math.random()*(i+1));
    [a[i],a[j]] = [a[j],a[i]];
  }
  return a;
}

async function getImageAvgColor(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 10; c.height = 10;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0, 10, 10);
        const d = ctx.getImageData(0,0,10,10).data;
        let r=0,g=0,b=0,n=d.length/4;
        for(let i=0;i<d.length;i+=4){r+=d[i];g+=d[i+1];b+=d[i+2];}
        resolve(`rgba(${~~(r/n)},${~~(g/n)},${~~(b/n)},0.7)`);
      } catch { resolve('rgba(180,140,100,0.7)'); }
    };
    img.onerror = () => resolve('rgba(180,140,100,0.7)');
  });
}

// ── Ambient init backgrounds ───────────────────────────────────────
(async function initAmbient() {
  const defaults = ['aesthetic golden hour bokeh', 'dreamy pastel flowers', 'moody atmospheric landscape'];
  for (let i = 0; i < defaults.length; i++) {
    try {
      const res  = await fetch(`${API}/api/images?query=${encodeURIComponent(defaults[i])}&count=1`);
      const data = await res.json();
      if (data.images?.[0]) {
        bgSlides[i].style.backgroundImage = `url(${data.images[0].url})`;
        if (i === 0) {
          bgSlides[0].classList.add('active');
          photoCredit.textContent = `photo by ${data.images[0].photographer} · unsplash`;
        }
      }
    } catch(e) {}
  }
})();
