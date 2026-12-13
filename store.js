const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DATA_FILE = path.join(__dirname, 'data', 'decks.json');

/**
 * Ensure the data directory and decks.json file exist.
 */
function ensureDataFile() {
  const dir = path.dirname(DATA_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, '[]', 'utf8');
  }
}

/**
 * Read all decks from disk.
 * @returns {Array}
 */
function readDecks() {
  ensureDataFile();
  const raw = fs.readFileSync(DATA_FILE, 'utf8');
  return JSON.parse(raw);
}

/**
 * Write all decks to disk.
 * @param {Array} decks
 */
function writeDecks(decks) {
  ensureDataFile();
  fs.writeFileSync(DATA_FILE, JSON.stringify(decks, null, 2), 'utf8');
}

function listDecks() {
  return readDecks().map((deck) => ({
    id: deck.id,
    title: deck.title,
    subject: deck.subject,
    createdAt: deck.createdAt,
    questionCount: deck.questions.length,
  }));
}

function getDeck(deckId) {
  const decks = readDecks();
  return decks.find((d) => d.id === deckId) || null;
}

function createDeck({ title, subject }) {
  const decks = readDecks();
  const newDeck = {
    id: uuidv4(),
    title: title.trim(),
    subject: (subject || 'General').trim(),
    createdAt: new Date().toISOString(),
    questions: [],
  };
  decks.unshift(newDeck);
  writeDecks(decks);
  return newDeck;
}

function deleteDeck(deckId) {
  const decks = readDecks();
  const filtered = decks.filter((d) => d.id !== deckId);
  if (filtered.length === decks.length) return false;
  writeDecks(filtered);
  return true;
}

function addQuestion(deckId, { prompt, options, correctIndex, explanation, difficulty }) {
  const decks = readDecks();
  const deck = decks.find((d) => d.id === deckId);
  if (!deck) return null;

  const question = {
    id: uuidv4(),
    prompt: prompt.trim(),
    options: options.map((o) => o.trim()),
    correctIndex: Number(correctIndex),
    explanation: (explanation || '').trim(),
    difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium',
  };
  deck.questions.push(question);
  writeDecks(decks);
  return question;
}

function updateQuestion(deckId, questionId, { prompt, options, correctIndex, explanation, difficulty }) {
  const decks = readDecks();
  const deck = decks.find((d) => d.id === deckId);
  if (!deck) return null;

  const q = deck.questions.find((item) => item.id === questionId);
  if (!q) return null;

  q.prompt = prompt.trim();
  q.options = options.map((o) => o.trim());
  q.correctIndex = Number(correctIndex);
  q.explanation = (explanation || '').trim();
  if (['easy', 'medium', 'hard'].includes(difficulty)) {
    q.difficulty = difficulty;
  }
  writeDecks(decks);
  return q;
}

function deleteQuestion(deckId, questionId) {
  const decks = readDecks();
  const deck = decks.find((d) => d.id === deckId);
  if (!deck) return false;

  const before = deck.questions.length;
  deck.questions = deck.questions.filter((item) => item.id !== questionId);
  if (deck.questions.length === before) return false;
  writeDecks(decks);
  return true;
}

module.exports = {
  listDecks,
  getDeck,
  createDeck,
  deleteDeck,
  addQuestion,
  updateQuestion,
  deleteQuestion,
};
