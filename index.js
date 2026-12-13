const http = require('http');
const os = require('os');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
const store = require('./store');
const rooms = require('./rooms');

const PORT = process.env.PORT || 3001;

const app = express();
app.use(cors());
app.use(express.json());

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'duoquiz-server' });
});

// List all decks
app.get('/api/decks', (_req, res) => {
  res.json(store.listDecks());
});

// Get a single deck with all questions
app.get('/api/decks/:deckId', (req, res) => {
  const deck = store.getDeck(req.params.deckId);
  if (!deck) return res.status(404).json({ error: 'Deck not found' });
  res.json(deck);
});

// Create a deck
app.post('/api/decks', (req, res) => {
  const { title, subject } = req.body || {};
  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'Deck title is required' });
  }
  const deck = store.createDeck({ title, subject });
  res.status(201).json(deck);
});

// Delete a deck
app.delete('/api/decks/:deckId', (req, res) => {
  const deleted = store.deleteDeck(req.params.deckId);
  if (!deleted) return res.status(404).json({ error: 'Deck not found' });
  res.json({ ok: true });
});

// Add a question to a deck
app.post('/api/decks/:deckId/questions', (req, res) => {
  const { prompt, options, correctIndex, explanation, difficulty } = req.body || {};
  if (!prompt || !Array.isArray(options) || options.length < 2) {
    return res.status(400).json({ error: 'Prompt and at least 2 options are required' });
  }
  if (correctIndex === undefined || correctIndex < 0 || correctIndex >= options.length) {
    return res.status(400).json({ error: 'Valid correctIndex is required' });
  }
  const question = store.addQuestion(req.params.deckId, {
    prompt,
    options,
    correctIndex,
    explanation,
    difficulty,
  });
  if (!question) return res.status(404).json({ error: 'Deck not found' });
  res.status(201).json(question);
});

// Update a question
app.put('/api/decks/:deckId/questions/:questionId', (req, res) => {
  const { prompt, options, correctIndex, explanation, difficulty } = req.body || {};
  if (!prompt || !Array.isArray(options) || options.length < 2) {
    return res.status(400).json({ error: 'Prompt and at least 2 options are required' });
  }
  const updated = store.updateQuestion(req.params.deckId, req.params.questionId, {
    prompt,
    options,
    correctIndex,
    explanation,
    difficulty,
  });
  if (!updated) return res.status(404).json({ error: 'Deck or question not found' });
  res.json(updated);
});

// Delete a question
app.delete('/api/decks/:deckId/questions/:questionId', (req, res) => {
  const deleted = store.deleteQuestion(req.params.deckId, req.params.questionId);
  if (!deleted) return res.status(404).json({ error: 'Deck or question not found' });
  res.json({ ok: true });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.on('message', (data) => rooms.handleMessage(ws, data));
  ws.on('close', () => rooms.handleDisconnect(ws));
});

function getLocalIPs() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`DuoQuiz server listening on http://localhost:${PORT}`);
  const ips = getLocalIPs();
  if (ips.length > 0) {
    console.log(`For phones on the same Wi-Fi, use: http://${ips[0]}:${PORT}`);
  }
});
