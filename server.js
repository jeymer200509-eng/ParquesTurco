/**
 * ==========================================================================
 * PARQUÉS TRACKER - SERVIDOR NODE.JS + BASE DE DATOS SQLITE
 * ==========================================================================
 * Sirve la aplicación web móvil y persiste el progreso de las partidas,
 * jugadores, bajas, soplados y penitencias ($200) en SQLite (data/parques.db).
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'parques.db');

// Asegurar carpeta de datos
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// ==========================================================================
// INICIALIZACIÓN DE BASE DE DATOS SQLITE
// ==========================================================================
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

db.exec(`
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    start_time INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    penalty_amount INTEGER NOT NULL DEFAULT 200,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS players (
    id TEXT NOT NULL,
    match_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color_id TEXT NOT NULL,
    color_name TEXT NOT NULL,
    hex TEXT NOT NULL,
    bg TEXT NOT NULL,
    glow TEXT NOT NULL,
    text_color TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (id, match_id),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'kill',
    killer_id TEXT,
    victim_id TEXT NOT NULL,
    penalty_amount INTEGER NOT NULL DEFAULT 200,
    timestamp INTEGER NOT NULL,
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_events_match_ts ON events(match_id, timestamp);
`);

// ==========================================================================
// HELPERS DE BASE DE DATOS
// ==========================================================================
function getMatchById(matchId) {
  const matchRow = db.prepare(`
    SELECT id, start_time, status, penalty_amount, created_at, updated_at
    FROM matches
    WHERE id = ?
  `).get(matchId);

  if (!matchRow) return null;

  const playerRows = db.prepare(`
    SELECT id, name, color_id, color_name, hex, bg, glow, text_color
    FROM players
    WHERE match_id = ?
    ORDER BY sort_order ASC
  `).all(matchId);

  const eventRows = db.prepare(`
    SELECT id, type, killer_id, victim_id, penalty_amount, timestamp
    FROM events
    WHERE match_id = ?
    ORDER BY timestamp ASC, rowid ASC
  `).all(matchId);

  return {
    id: matchRow.id,
    startTime: matchRow.start_time,
    status: matchRow.status,
    penaltyAmount: matchRow.penalty_amount,
    players: playerRows.map(p => ({
      id: p.id,
      name: p.name,
      colorId: p.color_id,
      colorName: p.color_name,
      hex: p.hex,
      bg: p.bg,
      glow: p.glow,
      text: p.text_color
    })),
    history: eventRows.map(e => ({
      id: e.id,
      type: e.type,
      killerId: e.killer_id,
      victimId: e.victim_id,
      penaltyAmount: e.penalty_amount,
      timestamp: e.timestamp
    }))
  };
}

function getActiveMatch() {
  const row = db.prepare(`
    SELECT id FROM matches
    WHERE status = 'active'
    ORDER BY updated_at DESC
    LIMIT 1
  `).get();

  return row ? getMatchById(row.id) : null;
}

// ==========================================================================
// HELPERS HTTP Y ARCHIVOS ESTÁTICOS
// ==========================================================================
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1e6) {
        reject(new Error('Body too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : pathname;
  try {
    relPath = decodeURIComponent(relPath);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  // Evitar acceso a archivos del servidor o base de datos
  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  if (
    normalized.startsWith('data') ||
    normalized === 'server.js' ||
    normalized.includes('..')
  ) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  const filePath = path.join(ROOT_DIR, normalized);
  if (!filePath.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600';

    // Soporte de peticiones por rango (necesario para reproducir audio en Safari / iPhone)
    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      let start = match && match[1] ? parseInt(match[1], 10) : 0;
      let end = match && match[2] ? parseInt(match[2], 10) : stats.size - 1;
      if (match && !match[1] && match[2]) {
        start = Math.max(0, stats.size - parseInt(match[2], 10));
        end = stats.size - 1;
      }
      if (isNaN(start) || isNaN(end) || start > end || start >= stats.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stats.size}` });
        return res.end();
      }
      end = Math.min(end, stats.size - 1);
      res.writeHead(206, {
        'Content-Type': contentType,
        'Content-Range': `bytes ${start}-${end}/${stats.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Cache-Control': cacheControl
      });
      return fs.createReadStream(filePath, { start, end }).pipe(res);
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

// ==========================================================================
// ROUTER DE API REST
// ==========================================================================
async function handleApi(req, res, pathname) {
  const method = req.method;

  // GET /api/health
  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, db: 'sqlite' });
  }

  // GET /api/match/active
  if (method === 'GET' && pathname === '/api/match/active') {
    const match = getActiveMatch();
    return sendJson(res, 200, { match });
  }

  // POST /api/match -> crear nueva partida activa
  if (method === 'POST' && pathname === '/api/match') {
    const body = await parseJsonBody(req);
    if (!body || !Array.isArray(body.players) || body.players.length < 2) {
      return sendJson(res, 400, { error: 'Se requieren al menos 2 jugadores' });
    }

    const now = Date.now();
    const matchId = body.id || `match_${now}`;
    const startTime = body.startTime || now;
    const penaltyAmount = Number(body.penaltyAmount) || 200;

    // Archivar partidas activas anteriores
    db.prepare(`UPDATE matches SET status = 'finished', updated_at = ? WHERE status = 'active'`).run(now);

    db.prepare(`
      INSERT INTO matches (id, start_time, status, penalty_amount, created_at, updated_at)
      VALUES (?, ?, 'active', ?, ?, ?)
    `).run(matchId, startTime, penaltyAmount, now, now);

    const insertPlayer = db.prepare(`
      INSERT INTO players (id, match_id, name, color_id, color_name, hex, bg, glow, text_color, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    body.players.forEach((p, idx) => {
      insertPlayer.run(
        p.id,
        matchId,
        p.name,
        p.colorId,
        p.colorName,
        p.hex,
        p.bg,
        p.glow,
        p.text || '#ffffff',
        idx
      );
    });

    const created = getMatchById(matchId);
    return sendJson(res, 201, { match: created });
  }

  // Rutas con :matchId
  const matchEventsMatch = pathname.match(/^\/api\/match\/([^/]+)\/events$/);
  if (method === 'POST' && matchEventsMatch) {
    const matchId = decodeURIComponent(matchEventsMatch[1]);
    const body = await parseJsonBody(req);
    const type = body.type === 'soplado' ? 'soplado' : 'kill';

    if (!body.victimId) {
      return sendJson(res, 400, { error: 'victimId es requerido' });
    }
    if (type === 'kill' && !body.killerId) {
      return sendJson(res, 400, { error: 'killerId es requerido para bajas' });
    }

    const now = Date.now();
    const evt = {
      id: body.id || `evt_${now}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      killerId: type === 'kill' ? body.killerId : null,
      victimId: body.victimId,
      penaltyAmount: Number(body.penaltyAmount) || 200,
      timestamp: body.timestamp || now
    };

    db.prepare(`
      INSERT INTO events (id, match_id, type, killer_id, victim_id, penalty_amount, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(evt.id, matchId, evt.type, evt.killerId, evt.victimId, evt.penaltyAmount, evt.timestamp);

    db.prepare(`UPDATE matches SET updated_at = ? WHERE id = ?`).run(now, matchId);

    return sendJson(res, 201, { ok: true, event: evt });
  }

  // DELETE /api/match/:matchId/events/last -> Deshacer último evento
  const undoMatch = pathname.match(/^\/api\/match\/([^/]+)\/events\/last$/);
  if (method === 'DELETE' && undoMatch) {
    const matchId = decodeURIComponent(undoMatch[1]);
    const lastEvt = db.prepare(`
      SELECT id, type, killer_id, victim_id, penalty_amount, timestamp
      FROM events
      WHERE match_id = ?
      ORDER BY timestamp DESC, rowid DESC
      LIMIT 1
    `).get(matchId);

    if (!lastEvt) {
      return sendJson(res, 200, { ok: true, deleted: null });
    }

    db.prepare(`DELETE FROM events WHERE id = ?`).run(lastEvt.id);
    db.prepare(`UPDATE matches SET updated_at = ? WHERE id = ?`).run(Date.now(), matchId);

    return sendJson(res, 200, {
      ok: true,
      deleted: {
        id: lastEvt.id,
        type: lastEvt.type,
        killerId: lastEvt.killer_id,
        victimId: lastEvt.victim_id,
        penaltyAmount: lastEvt.penalty_amount,
        timestamp: lastEvt.timestamp
      }
    });
  }

  // DELETE /api/match/:matchId/events/:eventId -> Eliminar evento puntual
  const deleteEvtMatch = pathname.match(/^\/api\/match\/([^/]+)\/events\/([^/]+)$/);
  if (method === 'DELETE' && deleteEvtMatch) {
    const matchId = decodeURIComponent(deleteEvtMatch[1]);
    const eventId = decodeURIComponent(deleteEvtMatch[2]);

    db.prepare(`DELETE FROM events WHERE id = ? AND match_id = ?`).run(eventId, matchId);
    db.prepare(`UPDATE matches SET updated_at = ? WHERE id = ?`).run(Date.now(), matchId);

    return sendJson(res, 200, { ok: true, deletedId: eventId });
  }

  // POST /api/match/:matchId/restart -> Borrar eventos y reiniciar reloj
  const restartMatch = pathname.match(/^\/api\/match\/([^/]+)\/restart$/);
  if (method === 'POST' && restartMatch) {
    const matchId = decodeURIComponent(restartMatch[1]);
    const now = Date.now();

    db.prepare(`DELETE FROM events WHERE match_id = ?`).run(matchId);
    db.prepare(`UPDATE matches SET start_time = ?, updated_at = ?, status = 'active' WHERE id = ?`).run(now, now, matchId);

    return sendJson(res, 200, { ok: true, startTime: now });
  }

  // POST /api/match/:matchId/finish -> Finalizar partida
  const finishMatch = pathname.match(/^\/api\/match\/([^/]+)\/finish$/);
  if (method === 'POST' && finishMatch) {
    const matchId = decodeURIComponent(finishMatch[1]);
    db.prepare(`UPDATE matches SET status = 'finished', updated_at = ? WHERE id = ?`).run(Date.now(), matchId);
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: 'Endpoint no encontrado' });
}

// ==========================================================================
// SERVIDOR HTTP
// ==========================================================================
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
    } else {
      serveStaticFile(req, res, pathname);
    }
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: 'Error interno del servidor' });
  }
});

function getLocalIPv4() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

server.listen(PORT, HOST, () => {
  const localIp = getLocalIPv4();
  console.log('====================================================');
  console.log('🎲 PARQUÉS TRACKER SERVER INICIADO');
  console.log(`📁 Base de datos SQLite: ${DB_PATH}`);
  console.log(`💻 Local:   http://localhost:${PORT}`);
  console.log(`📱 Celular: http://${localIp}:${PORT}`);
  console.log('====================================================');
});
