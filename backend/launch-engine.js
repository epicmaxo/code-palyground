const crypto = require('crypto');
const db = require('./db');

const DEFAULT_EXPIRATION_MINUTES = parseInt(process.env.LAUNCH_TOKEN_EXPIRATION_MINUTES || '60', 10);

function generateSecureToken() {
  return `launch_${crypto.randomBytes(32).toString('hex')}`;
}

function createLaunchToken({
  taskId,
  userId,
  workspaceId,
  parentSessionId,
  expiresInMinutes = DEFAULT_EXPIRATION_MINUTES,
}) {
  if (!taskId || !userId || !workspaceId) {
    throw new Error('taskId, userId, and workspaceId are required to issue a launch token.');
  }

  const token = generateSecureToken();
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000).toISOString();

  const insertStmt = db.prepare(
    'INSERT INTO launch_tokens (token, taskId, userId, workspaceId, parentSessionId, createdAt, expiresAt, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );

  insertStmt.run(
    token,
    taskId,
    userId,
    workspaceId,
    parentSessionId || `ps_${Date.now()}`,
    createdAt,
    expiresAt,
    'active'
  );

  return {
    token,
    taskId,
    userId,
    workspaceId,
    parentSessionId: parentSessionId || null,
    createdAt,
    expiresAt,
    expiresInMinutes,
    status: 'active',
    launchUrl: `/launch/${token}`,
  };
}

function verifyLaunchToken(tokenStr) {
  if (!tokenStr || typeof tokenStr !== 'string') {
    return { valid: false, expired: false, error: 'Unauthorized: Launch token missing.' };
  }

  const stmt = db.prepare('SELECT * FROM launch_tokens WHERE token = ?');
  const tokenRecord = stmt.get(tokenStr);

  if (!tokenRecord) {
    return { valid: false, expired: false, error: 'Unauthorized: Invalid launch credential.' };
  }

  if (tokenRecord.status === 'revoked') {
    return { valid: false, expired: true, error: 'Unauthorized: Launch session revoked.' };
  }

  const now = Date.now();
  const exp = new Date(tokenRecord.expiresAt).getTime();

  if (now >= exp) {
    const updateStmt = db.prepare('UPDATE launch_tokens SET status = ? WHERE token = ?');
    updateStmt.run('expired', tokenStr);
    return { valid: false, expired: true, error: 'Unauthorized: Launch session expired.' };
  }

  return {
    valid: true,
    tokenRecord,
    remainingSeconds: Math.max(0, Math.floor((exp - now) / 1000)),
  };
}

function revokeLaunchToken(tokenStr) {
  const updateStmt = db.prepare('UPDATE launch_tokens SET status = ? WHERE token = ?');
  updateStmt.run('revoked', tokenStr);
  return { success: true };
}

module.exports = {
  createLaunchToken,
  verifyLaunchToken,
  revokeLaunchToken,
};
