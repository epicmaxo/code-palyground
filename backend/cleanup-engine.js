const db = require('./db');

function startCleanupDaemon(executionsMap, intervalMs = 300000) {
  console.log('[CleanupEngine] Server-side VM/Container resource cleanup daemon initialized.');

  setInterval(() => {
    try {
      const now = Date.now();
      const allTokens = db.prepare('SELECT * FROM launch_tokens').all();

      const expiredTokens = new Set();
      for (const t of allTokens) {
        if (t.expiresAt && new Date(t.expiresAt).getTime() <= now) {
          expiredTokens.add(t.token);
          if (t.status === 'active') {
            db.prepare('UPDATE launch_tokens SET status = ? WHERE token = ?').run('expired', t.token);
          }
        }
      }

      let terminatedCount = 0;
      if (executionsMap && executionsMap.size > 0) {
        for (const [connId, execHandle] of executionsMap.entries()) {
          const parts = connId.split('|');
          const token = parts[0];

          if (expiredTokens.has(token)) {
            console.log(`[CleanupEngine] Terminating container process for expired session token: ${token}`);
            try {
              if (execHandle && typeof execHandle.kill === 'function') {
                execHandle.kill();
              }
            } catch (err) {}
            executionsMap.delete(connId);
            terminatedCount++;
          }
        }
      }

      if (terminatedCount > 0) {
        console.log(`[CleanupEngine] Successfully terminated ${terminatedCount} expired container executions.`);
      }
    } catch (error) {
      console.warn('[CleanupEngine] Resource cleanup cycle encountered error:', error.message);
    }
  }, intervalMs);
}

module.exports = {
  startCleanupDaemon,
};
