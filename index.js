const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const axios = require('axios');
const cors = require('cors');
const Groq = require('groq-sdk');

// ─── Config (hardcoded fallbacks so .env is optional) ──────────────
const CONFIG = {
  SPOTIFY_CLIENT_ID:     process.env.SPOTIFY_CLIENT_ID     || '2cdc46e31888421da005c426a5192ae5',
  SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET || '57399f0dcb944db7afb6af9395bd0974',
  YOUTUBE_API_KEY:       process.env.YOUTUBE_API_KEY       || 'AIzaSyDugbNLyEQAP7PdJNfZw74JoQe6NS_P2NQ',
  UNSPLASH_ACCESS_KEY:   process.env.UNSPLASH_ACCESS_KEY   || '0UaLTmPhromILKkXSSQy7iHy2CgMghV1e8RdeQc8oFc',
  GROQ_API_KEY:          process.env.GROQ_API_KEY          || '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',
  PORT:                  process.env.PORT                  || 3000
};

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const groq = new Groq({ apiKey: CONFIG.GROQ_API_KEY });

// ─── Routes ────────────────────────────────────────────────────────

// Search via iTunes (100% free, no key required)
app.get('/api/search', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q) return res.status(400).json({ error: 'Query required' });

    const response = await axios.get('https://itunes.apple.com/search', {
      params: { term: q, media: 'music', entity: 'song', limit: 8 }
    });

    const tracks = response.data.results.map(t => ({
      id: `itunes_${t.trackId}`,
      name: t.trackName,
      artist: t.artistName,
      album: t.collectionName,
      albumArt: t.artworkUrl100?.replace('100x100bb', '400x400bb'),
      duration: t.trackTimeMillis,
      preview_url: t.previewUrl,
      genre: t.primaryGenreName
    }));

    res.json({ tracks });
  } catch (err) {
    console.error('iTunes search error:', err.message);
    res.status(500).json({ error: 'Search failed' });
  }
});

// Track details stub (Groq analyses by name/artist, no Spotify needed)
app.get('/api/track/:id', async (req, res) => {
  res.json({ track: null, features: null });
});

// YouTube search for video ID
app.get('/api/youtube', async (req, res) => {
  try {
    const { song, artist } = req.query;
    const query = `${song} ${artist} official audio`;
    const response = await axios.get('https://www.googleapis.com/youtube/v3/search', {
      params: {
        part: 'snippet',
        q: query,
        type: 'video',
        maxResults: 1,
        videoCategoryId: '10',
        key: CONFIG.YOUTUBE_API_KEY
      }
    });
    const video = response.data.items[0];
    if (!video) return res.status(404).json({ error: 'No video found' });
    res.json({
      videoId: video.id.videoId,
      title: video.snippet.title,
      thumbnail: video.snippet.thumbnails.high?.url
    });
  } catch (err) {
    console.error('YouTube error:', err.response?.data || err.message);
    res.status(500).json({ error: 'YouTube search failed' });
  }
});

// Groq AI — analyse song vibe, return image queries + palette + mood
app.post('/api/analyse', async (req, res) => {
  try {
    const { song, artist, album, genre } = req.body;

    const prompt = `You are the world's most sophisticated visual curator for a luxury music experience app.
Your task: analyse this song and generate 6 ultra-specific Unsplash photo search queries that create a breathtaking, cohesive visual world while listening to it.

Song: "${song}" by ${artist}${album ? ` · Album: "${album}"` : ""}${genre ? ` · Genre: ${genre}` : ""}

Rules for your queries:
1. Each query must be HIGHLY SPECIFIC — include subject + lighting + mood + style (e.g. "woman reading letter candlelight soft bokeh film grain" not just "woman reading")
2. Think like a film director choosing shots — cinematographic, intentional, evocative
3. Vary the scale: mix close-ups (textures, details), mid-shots (scenes), wide shots (landscapes)
4. Match the song's energy precisely: slow sad songs → still water, fog, empty rooms; upbeat → golden hour, motion blur, laughter
5. Make it Pinterest-worthy: editorial, aesthetic, not stock-photo generic
6. Queries should flow together as a visual narrative

Examples of BAD queries: "aesthetic nature", "pretty flowers", "cozy room"
Examples of GOOD queries: "dried roses vintage letter desk golden afternoon light", "woman alone misty lake dawn reflection film photography", "rain window coffee steam morning grey light bokeh"

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "vibe": "2-4 evocative words e.g. \"melancholic golden reverie\"",
  "palette": ["#hex1", "#hex2", "#hex3"],
  "queries": ["specific query 1", "specific query 2", "specific query 3", "specific query 4", "specific query 5", "specific query 6"],
  "mood": "One achingly beautiful sentence capturing how this song feels."
}`;

    const completion = await groq.chat.completions.create({
      messages: [{ role: 'user', content: prompt }],
      model: 'llama-3.3-70b-versatile',
      temperature: 0.85,
      max_tokens: 500
    });

    const raw = completion.choices[0]?.message?.content?.trim();
    const clean = raw.replace(/```json|```/g, '').trim();
    const analysis = JSON.parse(clean);
    res.json(analysis);
  } catch (err) {
    console.error('Groq analysis error:', err.message);
    res.json({
      vibe: 'dreamy aesthetic',
      palette: ['#c9a96e', '#e8d5b7', '#8b7355'],
      queries: [
        'aesthetic golden hour bokeh photography',
        'dreamy pastel flowers vintage',
        'moody atmospheric misty forest',
        'soft candlelight cozy room aesthetic',
        'vintage film photography grain',
        'delicate aesthetic nature macro'
      ],
      mood: 'A beautiful moment suspended in time.'
    });
  }
});

// Unsplash image fetch
app.get('/api/images', async (req, res) => {
  try {
    const { query, count = 3 } = req.query;
    const response = await axios.get('https://api.unsplash.com/search/photos', {
      headers: { Authorization: `Client-ID ${CONFIG.UNSPLASH_ACCESS_KEY}` },
      params: {
        query,
        per_page: count,
        orientation: 'landscape',
        order_by: 'relevant'
      }
    });
    const images = response.data.results.map(img => ({
      url: img.urls.regular,
      full: img.urls.full,
      thumb: img.urls.small,
      alt: img.alt_description || query,
      photographer: img.user.name,
      color: img.color
    }));
    res.json({ images });
  } catch (err) {
    console.error('Unsplash error:', err.response?.data || err.message);
    res.status(500).json({ error: 'Image fetch failed' });
  }
});

// ─── Start ──────────────────────────────────────────────────────────
const PORT = CONFIG.PORT;
app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════╗
║       🎵  hugify is live!  🎵          ║
║   Open → http://localhost:${PORT}         ║
╚════════════════════════════════════════╝
  `);
});
