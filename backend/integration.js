const crypto = require('crypto');

function getSecret() {
  return process.env.LEARNING_APP_WEBHOOK_SECRET || process.env.CODEPLAY_INTEGRATION_SECRET || process.env.INTERNAL_WEBHOOK_SECRET || 'codeplay-shared-integration-secret-key-12345';
}

function verifyLaunchToken(token) {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const secret = getSecret();
    const headerStr = Buffer.from(parts[0], 'base64url').toString('utf8');
    const payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    const signature = parts[2];

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${parts[0]}.${parts[1]}`)
      .digest('base64url');

    if (signature !== expectedSig) {
      console.warn('[Integration] Invalid launch token signature');
      return null;
    }

    const payload = JSON.parse(payloadStr);
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      console.warn('[Integration] Launch token expired');
      return null;
    }

    return payload;
  } catch (err) {
    console.error('[Integration] Token verification error:', err.message);
    return null;
  }
}

async function sendCompletionWebhook(data) {
  const learningAppUrl = process.env.LEARNING_APP_API_URL || process.env.LEARNING_APP_BASE_URL || 'http://localhost:8000';
  const targetEndpoint = `${learningAppUrl.replace(/\/$/, '')}/learning/codeplay/webhook/`;
  const secret = getSecret();

  const payload = {
    eventId: `evt_${data.sessionId}_${Date.now()}`,
    taskId: data.taskId,
    sessionId: data.sessionId,
    lessonId: data.lessonId,
    courseId: data.courseId,
    externalUserId: data.externalUserId || data.userId,
    status: data.status,
    score: data.score,
    completed: data.completed,
    feedback: data.feedback || data.summary || '',
    criteria: data.criteria || [],
    timestamp: new Date().toISOString()
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', secret).update(payloadBytes).digest('hex');

  console.log(`[CodePlay Integration] Sending completion webhook for session ${data.sessionId} to ${targetEndpoint}...`);

  let attempts = 0;
  const maxAttempts = 3;

  while (attempts < maxAttempts) {
    attempts++;
    try {
      const response = await fetch(targetEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CodePlay-Signature': signature,
          'X-Integration-Secret': secret
        },
        body: payloadBytes
      });

      if (response.ok) {
        const resJson = await response.json();
        console.log(`[CodePlay Integration] Webhook delivered successfully:`, resJson);
        return { success: true, response: resJson };
      } else {
        const errText = await response.text();
        console.warn(`[CodePlay Integration] Webhook HTTP ${response.status} (attempt ${attempts}/${maxAttempts}): ${errText}`);
      }
    } catch (err) {
      console.warn(`[CodePlay Integration] Webhook error (attempt ${attempts}/${maxAttempts}): ${err.message}`);
    }

    // Wait 1 second before retrying
    if (attempts < maxAttempts) {
      await new Promise(r => setTimeout(r, 1000));
    }
  }

  console.error(`[CodePlay Integration] Webhook failed after ${maxAttempts} attempts.`);
  return { success: false, error: 'Max delivery attempts reached.' };
}

module.exports = {
  verifyLaunchToken,
  sendCompletionWebhook,
  getSecret
};
