import {Router} from 'express';
import {
  type AuthRequest,
  clearAuthCookie,
  hashPassword,
  requireAuth,
  resolveUserFromRequest,
  setAuthCookie,
  signToken,
  verifyPassword,
} from '../auth.ts';
import {db, getJwtSecret} from '../db.ts';
import {encryptSecret, generateAppPassword} from '../subsonic/credentials.ts';
import {HEARTBEAT_HINT_MS, clearPresence, recordPresence} from '../presence.ts';

export const authRouter = Router();

authRouter.get('/status', (req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as {count: number};
  const user = resolveUserFromRequest(req);
  res.json({
    hasUsers: countRow.count > 0,
    user,
  });
});

authRouter.post('/setup', (req, res) => {
  const countRow = db.prepare('SELECT COUNT(*) as count FROM users').get() as {count: number};
  if (countRow.count > 0) {
    res.status(409).json({error: 'Initial admin account has already been created'});
    return;
  }

  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (username.length < 3 || username.length > 32) {
    res.status(400).json({error: 'Username must be between 3 and 32 characters'});
    return;
  }
  if (password.length < 6) {
    res.status(400).json({error: 'Password must be at least 6 characters'});
    return;
  }

  const hash = hashPassword(password);
  const info = db
    .prepare(
      "INSERT INTO users (username, password_hash, role, can_download) VALUES (?, ?, 'admin', 1)"
    )
    .run(username, hash);

  const user = {
    id: Number(info.lastInsertRowid),
    username,
    role: 'admin' as const,
    can_download: true,
    full_library: true,
    created_at: new Date().toISOString(),
  };

  db.prepare('UPDATE users SET last_login_at = ?, last_seen_at = ? WHERE id = ?').run(
    Date.now(),
    Date.now(),
    user.id
  );

  const token = signToken(user.id);
  setAuthCookie(res, token);
  res.status(201).json({user, token});
});

authRouter.post('/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    res.status(400).json({error: 'Username and password are required'});
    return;
  }

  const row = db
    .prepare(
      'SELECT id, username, password_hash, role, can_download, full_library, created_at FROM users WHERE username = ?'
    )
    .get(username) as
    | {
        id: number;
        username: string;
        password_hash: string;
        role: 'admin' | 'listener';
        can_download: number;
        full_library: number;
        created_at: string;
      }
    | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({error: 'Invalid username or password'});
    return;
  }

  const user = {
    id: row.id,
    username: row.username,
    role: row.role,
    can_download: Boolean(row.can_download) || row.role === 'admin',
    full_library: Boolean(row.full_library) || row.role === 'admin',
    created_at: row.created_at,
  };

  db.prepare('UPDATE users SET last_login_at = ?, last_seen_at = ? WHERE id = ?').run(
    Date.now(),
    Date.now(),
    row.id
  );

  const token = signToken(user.id);
  setAuthCookie(res, token);
  res.json({user, token});
});

authRouter.post('/logout', (req, res) => {
  const current = resolveUserFromRequest(req);
  if (current) clearPresence(current.id);
  clearAuthCookie(res);
  res.json({ok: true});
});

// Subsonic API access: a separate app password that only works at /rest (never for the web app).
authRouter.get('/subsonic', requireAuth, (req: AuthRequest, res) => {
  const row = db.prepare('SELECT subsonic_secret FROM users WHERE id = ?').get(req.user!.id) as
    | {subsonic_secret: string | null}
    | undefined;
  res.json({enabled: Boolean(row?.subsonic_secret), username: req.user!.username});
});

authRouter.post('/subsonic/password', requireAuth, (req: AuthRequest, res) => {
  const password = generateAppPassword();
  db.prepare('UPDATE users SET subsonic_secret = ? WHERE id = ?').run(
    encryptSecret(password, getJwtSecret()),
    req.user!.id
  );
  // Shown once. Generating a new one signs every Subsonic app out.
  res.json({enabled: true, username: req.user!.username, password});
});

authRouter.delete('/subsonic', requireAuth, (req: AuthRequest, res) => {
  db.prepare('UPDATE users SET subsonic_secret = NULL WHERE id = ?').run(req.user!.id);
  res.json({enabled: false});
});

// Heartbeat from an open player: what (if anything) is playing. Shown to admins in Settings → Users.
const lastSeenWrites = new Map<number, number>();
authRouter.post('/presence', requireAuth, (req: AuthRequest, res) => {
  const userId = req.user!.id;
  if (req.body?.offline === true) {
    clearPresence(userId);
  } else {
    recordPresence(userId, {
      playing: req.body?.playing,
      title: req.body?.title,
      artist: req.body?.artist,
    });
    // Persist "last active" at most every 5 minutes so heartbeats do not write to disk constantly.
    const now = Date.now();
    if (now - (lastSeenWrites.get(userId) ?? 0) > 5 * 60_000) {
      lastSeenWrites.set(userId, now);
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, userId);
    }
  }
  res.json({ok: true, intervalMs: HEARTBEAT_HINT_MS});
});

authRouter.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({user: req.user});
});

authRouter.post('/password', requireAuth, (req: AuthRequest, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (newPassword.length < 6) {
    res.status(400).json({error: 'New password must be at least 6 characters'});
    return;
  }

  const row = db
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .get(req.user!.id) as {password_hash: string} | undefined;

  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    res.status(400).json({error: 'Current password is incorrect'});
    return;
  }

  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    hashPassword(newPassword),
    req.user!.id
  );
  res.json({ok: true});
});
