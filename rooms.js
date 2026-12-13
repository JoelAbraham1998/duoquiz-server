const { v4: uuidv4 } = require('uuid');
const store = require('./store');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map();

function generateRoomCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return uuidv4().slice(0, 6).toUpperCase();
}

function send(ws, type, payload = {}) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function broadcast(room, type, payload = {}) {
  for (const player of room.players) {
    send(player.ws, type, payload);
  }
}

function serializePlayers(room) {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    score: p.score,
    isHost: p.id === room.hostId,
    answered: room.currentAnswers.has(p.id),
  }));
}

function getDifficultyCounts(questions = []) {
  const counts = { all: questions.length, easy: 0, medium: 0, hard: 0 };
  for (const q of questions) {
    const lvl = q.difficulty || 'medium';
    if (counts[lvl] !== undefined) counts[lvl] += 1;
  }
  return counts;
}

function broadcastRoomState(room) {
  const counts = getDifficultyCounts(room.deck.questions);
  broadcast(room, 'room_state', {
    code: room.code,
    status: room.status,
    studyMode: room.studyMode,
    difficulty: room.difficulty,
    difficultyCounts: counts,
    deck: {
      id: room.deck.id,
      title: room.deck.title,
      subject: room.deck.subject,
      questionCount: room.deck.questions.length,
    },
    hostId: room.hostId,
    players: serializePlayers(room),
    currentIndex: room.currentIndex,
    totalQuestions: (room.activeQuestions || room.deck.questions).length,
  });
}

function clearQuestionTimer(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
}

function createRoom(ws, { playerName, deckId, studyMode = 'relaxed', difficulty = 'all' }) {
  const deck = store.getDeck(deckId);
  if (!deck) {
    send(ws, 'error', { message: 'Selected deck was not found.' });
    return;
  }
  if (!deck.questions || deck.questions.length === 0) {
    send(ws, 'error', { message: 'Add at least one question to this deck before starting.' });
    return;
  }

  const code = generateRoomCode();
  const playerId = uuidv4();
  const validDiff = ['all', 'easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'all';
  const room = {
    code,
    hostId: playerId,
    deck,
    activeQuestions: deck.questions,
    studyMode: studyMode === 'timed' ? 'timed' : 'relaxed',
    difficulty: validDiff,
    status: 'lobby',
    currentIndex: 0,
    currentAnswers: new Map(),
    missedQuestions: [],
    timer: null,
    questionStartedAt: null,
    players: [
      {
        id: playerId,
        name: (playerName || 'Player 1').trim(),
        score: 0,
        ws,
      },
    ],
  };

  rooms.set(code, room);
  ws.roomCode = code;
  ws.playerId = playerId;

  send(ws, 'joined_room', { playerId, code });
  broadcastRoomState(room);
}

function joinRoom(ws, { code, playerName }) {
  const normalized = (code || '').trim().toUpperCase();
  const room = rooms.get(normalized);
  if (!room) {
    send(ws, 'error', { message: `Room "${normalized}" not found.` });
    return;
  }
  if (room.status !== 'lobby') {
    send(ws, 'error', { message: 'This quiz has already started.' });
    return;
  }

  const playerId = uuidv4();
  room.players.push({
    id: playerId,
    name: (playerName || `Player ${room.players.length + 1}`).trim(),
    score: 0,
    ws,
  });

  ws.roomCode = normalized;
  ws.playerId = playerId;

  send(ws, 'joined_room', { playerId, code: normalized });
  broadcastRoomState(room);
}

function setStudyMode(ws, { studyMode }) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId || room.status !== 'lobby') return;
  room.studyMode = studyMode === 'timed' ? 'timed' : 'relaxed';
  broadcastRoomState(room);
}

function setDifficulty(ws, { difficulty }) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId || room.status !== 'lobby') return;
  room.difficulty = ['all', 'easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'all';
  broadcastRoomState(room);
}

function sendCurrentQuestion(room) {
  clearQuestionTimer(room);
  room.currentAnswers.clear();
  room.status = 'question';
  room.questionStartedAt = Date.now();

  const questions = room.activeQuestions || room.deck.questions;
  const q = questions[room.currentIndex];
  const durationSec = room.studyMode === 'timed' ? 20 : null;

  broadcast(room, 'question', {
    index: room.currentIndex,
    total: questions.length,
    durationSec,
    question: {
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      difficulty: q.difficulty || 'medium',
    },
    players: serializePlayers(room),
  });

  if (durationSec) {
    room.timer = setTimeout(() => {
      revealCurrentQuestion(room);
    }, durationSec * 1000);
  }
}

function revealCurrentQuestion(room) {
  if (room.status !== 'question') return;
  clearQuestionTimer(room);
  room.status = 'reveal';

  const questions = room.activeQuestions || room.deck.questions;
  const q = questions[room.currentIndex];
  const answersByPlayer = [];
  let anyoneMissed = false;

  for (const player of room.players) {
    const picked = room.currentAnswers.has(player.id)
      ? room.currentAnswers.get(player.id)
      : null;
    const isCorrect = picked === q.correctIndex;
    if (isCorrect) {
      player.score += 1;
    } else {
      anyoneMissed = true;
    }
    answersByPlayer.push({
      playerId: player.id,
      name: player.name,
      pickedIndex: picked,
      isCorrect,
      score: player.score,
    });
  }

  if (anyoneMissed) {
    room.missedQuestions.push({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
      answers: answersByPlayer,
    });
  }

  broadcast(room, 'question_result', {
    index: room.currentIndex,
    total: questions.length,
    correctIndex: q.correctIndex,
    explanation: q.explanation,
    answers: answersByPlayer,
    players: serializePlayers(room),
  });
}

function startQuiz(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId) return;

  // Refresh deck from store in case questions were edited
  const freshDeck = store.getDeck(room.deck.id);
  if (!freshDeck || freshDeck.questions.length === 0) {
    send(ws, 'error', { message: 'Deck has no questions.' });
    return;
  }
  const filtered =
    room.difficulty === 'all'
      ? freshDeck.questions
      : freshDeck.questions.filter((item) => (item.difficulty || 'medium') === room.difficulty);

  if (filtered.length === 0) {
    send(ws, 'error', {
      message: `No ${room.difficulty} questions in this deck. Pick another difficulty.`,
    });
    return;
  }

  room.deck = freshDeck;
  room.activeQuestions = filtered;
  room.currentIndex = 0;
  room.missedQuestions = [];
  for (const p of room.players) {
    p.score = 0;
  }

  sendCurrentQuestion(room);
}

function submitAnswer(ws, { optionIndex }) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.status !== 'question') return;
  if (room.currentAnswers.has(ws.playerId)) return;

  room.currentAnswers.set(ws.playerId, Number(optionIndex));

  broadcast(room, 'player_answered', {
    playerId: ws.playerId,
    players: serializePlayers(room),
  });

  if (room.currentAnswers.size >= room.players.length) {
    revealCurrentQuestion(room);
  }
}

function forceReveal(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId || room.status !== 'question') return;
  revealCurrentQuestion(room);
}

function nextQuestion(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId || room.status !== 'reveal') return;

  const questions = room.activeQuestions || room.deck.questions;
  if (room.currentIndex + 1 >= questions.length) {
    clearQuestionTimer(room);
    room.status = 'finished';
    broadcast(room, 'quiz_finished', {
      total: questions.length,
      players: serializePlayers(room),
      missedQuestions: room.missedQuestions,
    });
  } else {
    room.currentIndex += 1;
    sendCurrentQuestion(room);
  }
}

function playAgain(ws) {
  const room = rooms.get(ws.roomCode);
  if (!room || room.hostId !== ws.playerId) return;
  clearQuestionTimer(room);
  room.status = 'lobby';
  room.currentIndex = 0;
  room.currentAnswers.clear();
  room.missedQuestions = [];
  for (const p of room.players) {
    p.score = 0;
  }
  broadcastRoomState(room);
}

function handleDisconnect(ws) {
  const code = ws.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) return;

  room.players = room.players.filter((p) => p.id !== ws.playerId);
  if (room.players.length === 0) {
    clearQuestionTimer(room);
    rooms.delete(code);
    return;
  }

  if (room.hostId === ws.playerId) {
    room.hostId = room.players[0].id;
  }

  broadcastRoomState(room);

  if (room.status === 'question' && room.currentAnswers.size >= room.players.length) {
    revealCurrentQuestion(room);
  }
}

function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch {
    send(ws, 'error', { message: 'Invalid JSON message.' });
    return;
  }

  switch (msg.type) {
    case 'create_room':
      createRoom(ws, msg);
      break;
    case 'join_room':
      joinRoom(ws, msg);
      break;
    case 'set_study_mode':
      setStudyMode(ws, msg);
      break;
    case 'set_difficulty':
      setDifficulty(ws, msg);
      break;
    case 'start_quiz':
      startQuiz(ws);
      break;
    case 'submit_answer':
      submitAnswer(ws, msg);
      break;
    case 'force_reveal':
      forceReveal(ws);
      break;
    case 'next_question':
      nextQuestion(ws);
      break;
    case 'play_again':
      playAgain(ws);
      break;
    case 'leave_room':
      handleDisconnect(ws);
      ws.roomCode = null;
      ws.playerId = null;
      break;
    default:
      send(ws, 'error', { message: `Unknown message type: ${msg.type}` });
  }
}

module.exports = {
  handleMessage,
  handleDisconnect,
};
