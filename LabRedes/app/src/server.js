const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const client = require('prom-client');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const arenaApi = express();
arenaApi.use(express.json());

const TOKEN_KEY = process.env.JWT_SECRET || 'gameops-arena-local-secret';
const PORT = process.env.PORT || 4000;

const logFolder = path.join(__dirname, '..', 'logs');
const dataFolder = path.join(__dirname, '..', 'data');
fs.mkdirSync(logFolder, { recursive: true });
fs.mkdirSync(dataFolder, { recursive: true });
const eventFile = fs.createWriteStream(path.join(logFolder, 'arena-events.log'), { flags: 'a' });

const storage = new Database(path.join(dataFolder, 'gameops-arena.sqlite'));
storage.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nickname TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    email TEXT,
    role TEXT DEFAULT 'player',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS game_collection (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    genre TEXT,
    platform TEXT,
    studio TEXT,
    release_year INTEGER,
    status TEXT DEFAULT 'Na biblioteca',
    progress INTEGER DEFAULT 0,
    hours_played REAL DEFAULT 0,
    favorite INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS game_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES game_collection(id),
    score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 10),
    note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'gameops_' });

const requestsCounter = new client.Counter({
  name: 'gameops_http_requests_total',
  help: 'Total de chamadas HTTP monitoradas pelo GameOps Arena',
  labelNames: ['method', 'route', 'status']
});
registry.registerMetric(requestsCounter);

const latencyHistogram = new client.Histogram({
  name: 'gameops_http_latency_seconds',
  help: 'Tempo de resposta dos endpoints da aplicação',
  labelNames: ['method', 'route'],
  buckets: [0.02, 0.08, 0.15, 0.4, 0.8, 1.5, 3, 6]
});
registry.registerMetric(latencyHistogram);

const collectionGauge = new client.Gauge({
  name: 'gameops_collection_games_total',
  help: 'Quantidade atual de jogos cadastrados na coleção'
});
registry.registerMetric(collectionGauge);

const incidentCounter = new client.Counter({
  name: 'gameops_incidents_total',
  help: 'Quantidade de incidentes simulados pelo laboratório',
  labelNames: ['kind']
});
registry.registerMetric(incidentCounter);

const logEvent = (payload) => {
  const row = {
    timestamp: new Date().toISOString(),
    service: 'gameops-arena',
    level: payload.level || 'INFO',
    event: payload.event || 'ARENA_EVENT',
    ...payload
  };
  const line = JSON.stringify(row) + '\n';
  process.stdout.write(line);
  eventFile.write(line);
};

const updateCollectionGauge = () => {
  const total = storage.prepare('SELECT COUNT(*) AS total FROM game_collection').get().total;
  collectionGauge.set(total);
};
updateCollectionGauge();

arenaApi.use((req, res, next) => {
  req.traceId = uuidv4();
  const finishTimer = latencyHistogram.startTimer();
  const start = Date.now();

  res.on('finish', () => {
    const routeLabel = req.route?.path || req.path;
    requestsCounter.inc({ method: req.method, route: routeLabel, status: String(res.statusCode) });
    finishTimer({ method: req.method, route: routeLabel });

    logEvent({
      level: res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO',
      event: 'ARENA_HTTP_TRACE',
      message: `Rota processada: ${req.method} ${req.path}`,
      method: req.method,
      endpoint: req.path,
      status_code: res.statusCode,
      duration_ms: Date.now() - start,
      trace_id: req.traceId,
      player: req.player?.nickname || 'guest'
    });
  });

  next();
});

function requirePlayer(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Acesso negado: token ausente' });

  try {
    req.player = jwt.verify(token, TOKEN_KEY);
    next();
  } catch (error) {
    logEvent({ level: 'WARN', event: 'PLAYER_TOKEN_REJECTED', message: 'Token recusado no gateway da arena' });
    res.status(401).json({ error: 'Sessão inválida' });
  }
}

arenaApi.use(express.static(path.join(__dirname, '..', 'public')));
arenaApi.get('/', (_, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

arenaApi.post('/auth/signup', (req, res) => {
  const { nickname, password, email } = req.body;
  if (!nickname || !password) return res.status(400).json({ error: 'Nickname e senha são obrigatórios' });

  try {
    const passwordHash = bcrypt.hashSync(password, 10);
    const result = storage.prepare('INSERT INTO players (nickname, password_hash, email) VALUES (?, ?, ?)')
      .run(nickname, passwordHash, email || null);

    logEvent({ event: 'PLAYER_CREATED', message: 'Novo player cadastrado na arena', player_id: result.lastInsertRowid, nickname });
    res.status(201).json({ id: result.lastInsertRowid, nickname, email: email || null });
  } catch (error) {
    logEvent({ level: 'WARN', event: 'PLAYER_SIGNUP_BLOCKED', message: 'Cadastro recusado: nickname já utilizado', nickname });
    res.status(409).json({ error: 'Esse nickname já está em uso' });
  }
});

arenaApi.post('/auth/login', (req, res) => {
  const { nickname, password } = req.body;
  const player = storage.prepare('SELECT * FROM players WHERE nickname = ?').get(nickname);

  if (!player || !bcrypt.compareSync(password || '', player.password_hash)) {
    logEvent({ level: 'WARN', event: 'LOGIN_FAILED', message: 'Login falhou no GameOps Arena', nickname: nickname || 'sem_nickname' });
    return res.status(401).json({ error: 'Nickname ou senha inválidos' });
  }

  const token = jwt.sign({ id: player.id, nickname: player.nickname, role: player.role }, TOKEN_KEY, { expiresIn: '24h' });
  logEvent({ event: 'PLAYER_LOGIN_OK', message: 'Player autenticado com sucesso', player_id: player.id, nickname: player.nickname });
  res.json({ token, nickname: player.nickname });
});

arenaApi.get('/players', requirePlayer, (req, res) => {
  const rows = storage.prepare('SELECT id, nickname, email, role, created_at FROM players ORDER BY id DESC').all();
  res.json(rows);
});

arenaApi.patch('/players/:id', requirePlayer, (req, res) => {
  const { email, role } = req.body;
  const result = storage.prepare('UPDATE players SET email = ?, role = COALESCE(?, role) WHERE id = ?')
    .run(email || null, role || null, req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Player não encontrado' });

  logEvent({ event: 'PLAYER_PROFILE_UPDATED', message: 'Dados de player atualizados', target_player_id: Number(req.params.id) });
  res.json(storage.prepare('SELECT id, nickname, email, role FROM players WHERE id = ?').get(req.params.id));
});

arenaApi.delete('/players/:id', requirePlayer, (req, res) => {
  const result = storage.prepare('DELETE FROM players WHERE id = ?').run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Player não encontrado' });
  logEvent({ event: 'PLAYER_REMOVED', message: 'Player removido da arena', target_player_id: Number(req.params.id) });
  res.status(204).send();
});

arenaApi.get('/library/games', requirePlayer, (req, res) => {
  const games = storage.prepare(`
    SELECT g.*,
           COALESCE(ROUND(AVG(n.score), 1), '-') AS average_score,
           COUNT(n.id) AS notes_count
    FROM game_collection g
    LEFT JOIN game_notes n ON n.game_id = g.id
    GROUP BY g.id
    ORDER BY favorite DESC, id DESC
  `).all();
  res.json(games);
});

arenaApi.post('/library/games', requirePlayer, (req, res) => {
  const { title, genre, platform, studio, release_year, status, progress, hours_played, favorite } = req.body;
  if (!title) return res.status(400).json({ error: 'Informe o título do jogo' });

  const result = storage.prepare(`
    INSERT INTO game_collection (title, genre, platform, studio, release_year, status, progress, hours_played, favorite)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    title, genre || null, platform || null, studio || null,
    release_year || null, status || 'Na biblioteca', progress || 0, hours_played || 0, favorite ? 1 : 0
  );

  updateCollectionGauge();
  logEvent({ event: 'GAME_CREATED', message: 'Jogo inserido no catálogo gamer', game_id: result.lastInsertRowid, title, genre, platform, status });
  res.status(201).json({ id: result.lastInsertRowid, title, genre, platform, studio, release_year, status, progress, hours_played, favorite: !!favorite });
});

arenaApi.get('/library/games/:id', requirePlayer, (req, res) => {
  const game = storage.prepare('SELECT * FROM game_collection WHERE id = ?').get(req.params.id);
  if (!game) return res.status(404).json({ error: 'Jogo não localizado' });
  res.json(game);
});

arenaApi.put('/library/games/:id', requirePlayer, (req, res) => {
  const { title, genre, platform, studio, release_year, status, progress, hours_played, favorite } = req.body;
  const result = storage.prepare(`
    UPDATE game_collection
       SET title = ?, genre = ?, platform = ?, studio = ?, release_year = ?, status = ?, progress = ?, hours_played = ?, favorite = ?
     WHERE id = ?
  `).run(title, genre || null, platform || null, studio || null, release_year || null, status || 'Na biblioteca', progress || 0, hours_played || 0, favorite ? 1 : 0, req.params.id);

  if (!result.changes) return res.status(404).json({ error: 'Jogo não localizado' });
  logEvent({ event: 'GAME_UPDATED', message: 'Ficha do jogo atualizada', game_id: Number(req.params.id), title, status });
  res.json(storage.prepare('SELECT * FROM game_collection WHERE id = ?').get(req.params.id));
});

arenaApi.patch('/library/games/:id/favorite', requirePlayer, (req, res) => {
  const current = storage.prepare('SELECT id, title, favorite FROM game_collection WHERE id = ?').get(req.params.id);
  if (!current) return res.status(404).json({ error: 'Jogo não localizado' });

  const nextValue = current.favorite ? 0 : 1;
  storage.prepare('UPDATE game_collection SET favorite = ? WHERE id = ?').run(nextValue, req.params.id);
  logEvent({ event: 'GAME_FAVORITE_TOGGLED', message: 'Recurso extra usado: jogo marcado/desmarcado como favorito', game_id: Number(req.params.id), favorite: Boolean(nextValue) });
  res.json({ id: current.id, favorite: Boolean(nextValue) });
});

arenaApi.delete('/library/games/:id', requirePlayer, (req, res) => {
  storage.prepare('DELETE FROM game_notes WHERE game_id = ?').run(req.params.id);
  const result = storage.prepare('DELETE FROM game_collection WHERE id = ?').run(req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Jogo não localizado' });

  updateCollectionGauge();
  logEvent({ event: 'GAME_DELETED', message: 'Jogo removido do catálogo', game_id: Number(req.params.id) });
  res.status(204).send();
});

arenaApi.get('/library/games/:id/notes', requirePlayer, (req, res) => {
  const notes = storage.prepare('SELECT * FROM game_notes WHERE game_id = ? ORDER BY created_at DESC').all(req.params.id);
  res.json(notes);
});

arenaApi.post('/library/games/:id/notes', requirePlayer, (req, res) => {
  const { score, note } = req.body;
  const game = storage.prepare('SELECT id FROM game_collection WHERE id = ?').get(req.params.id);
  if (!game) return res.status(404).json({ error: 'Jogo não localizado' });
  if (score < 0 || score > 10) return res.status(400).json({ error: 'A nota precisa ficar entre 0 e 10' });

  storage.prepare('INSERT INTO game_notes (game_id, score, note) VALUES (?, ?, ?)').run(req.params.id, score, note || null);
  logEvent({ event: 'GAME_NOTE_CREATED', message: 'Nota/comentário registrado para jogo', game_id: Number(req.params.id), score });
  res.status(201).json({ game_id: Number(req.params.id), score, note: note || null });
});

arenaApi.get('/library/summary', requirePlayer, (req, res) => {
  const total = storage.prepare('SELECT COUNT(*) AS total FROM game_collection').get().total;
  const notes = storage.prepare('SELECT COUNT(*) AS total FROM game_notes').get().total;
  const playing = storage.prepare("SELECT COUNT(*) AS total FROM game_collection WHERE status = 'Jogando'").get().total;
  const finished = storage.prepare("SELECT COUNT(*) AS total FROM game_collection WHERE status = 'Finalizado'").get().total;
  const favorites = storage.prepare('SELECT COUNT(*) AS total FROM game_collection WHERE favorite = 1').get().total;
  res.json({ total_games: total, total_notes: notes, playing, finished, favorites });
});

arenaApi.get('/metrics', async (_, res) => {
  res.set('Content-Type', registry.contentType);
  res.end(await registry.metrics());
});

arenaApi.get('/health', (_, res) => res.json({ status: 'ok', app: 'gameops-arena', mode: 'observability-lab' }));

arenaApi.get('/incidents/error-burst', (_, res) => {
  incidentCounter.inc({ kind: 'error_burst' });
  if (Math.random() > 0.35) {
    logEvent({ level: 'ERROR', event: 'MATCHMAKING_ERROR', message: 'Falha simulada no matchmaking do catálogo de jogos' });
    return res.status(500).json({ error: 'MATCHMAKING_ERROR: falha simulada ao buscar partida/catálogo' });
  }
  logEvent({ level: 'INFO', event: 'MATCHMAKING_RECOVERED', message: 'Matchmaking respondeu sem erro nessa tentativa' });
  res.json({ status: 'matchmaking respondeu', chance: '65% de erro nesta rota' });
});

arenaApi.get('/incidents/cpu-boss', (_, res) => {
  const start = Date.now();
  incidentCounter.inc({ kind: 'cpu_boss' });
  while (Date.now() - start < 2200) {
    Math.sqrt(Math.random() * 9999999);
  }
  logEvent({ level: 'WARN', event: 'CPU_BOSS_FIGHT', message: 'Sobrecarga simulada durante cálculo de ranking gamer', duration_ms: Date.now() - start });
  res.json({ status: 'CPU_BOSS_FIGHT executado', duration_ms: Date.now() - start });
});

arenaApi.get('/incidents/lag-spike', async (_, res) => {
  incidentCounter.inc({ kind: 'lag_spike' });
  logEvent({ level: 'WARN', event: 'LAG_SPIKE', message: 'Instabilidade simulada: carregamento lento de loja externa' });
  await new Promise(resolve => setTimeout(resolve, 4500));
  res.json({ status: 'LAG_SPIKE concluído', delay_ms: 4500 });
});

arenaApi.listen(PORT, () => logEvent({ event: 'ARENA_STARTED', message: `GameOps Arena ativo na porta ${PORT}` }));
