const express = require('express');

const app = express();
app.use(express.json());

const PORT = 5050;
const CODEPLAY_URL = 'http://localhost:4000';

let currentSessionId = null;

// The webhook receiver (Your external LMS)
app.post('/webhook', (req, res) => {
  console.log('\n======================================================');
  console.log('🔔 WEBHOOK RECEIVED FROM CODEPLAY!');
  console.log('======================================================');
  console.log('Task Status:', req.body.taskStatus);
  console.log('Score:', req.body.score);
  console.log('Summary:', req.body.summary);
  console.log('Failed Areas:', req.body.failedAreas);
  console.log('Session ID:', req.body.sessionId);
  console.log('Return URL:', req.body.returnUrl);
  console.log('======================================================\n');
  
  if (req.body.taskStatus === 'completed') {
      console.log('✅ The student passed the challenge! The external LMS can now disable the "Launch" button and mark the module complete.');
  } else {
      console.log(`❌ The student submitted, but their status is: ${req.body.taskStatus}. The external LMS can log this attempt.`);
  }
  
  res.sendStatus(200);
  
  setTimeout(() => process.exit(0), 500);
});

app.listen(PORT, async () => {
  console.log(`\nExternal Platform Emulator listening on port ${PORT}...`);
  
  console.log('\n1. Generating a new task (Simulating student clicking "Start")...');
  
  try {
    const response = await fetch(`${CODEPLAY_URL}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Test Webhook Flow',
        description: 'Submit an empty file.',
        criteria: 'Just submit.',
        userId: 'test_student_123',
        taskId: 'task_test_webhook',
        workspaceId: null,
        sessionId: 'session_webhook_' + Date.now(),
        callbackUrl: `http://localhost:${PORT}/webhook`, // The CodePlay backend will call this!
        returnUrl: 'https://external-lms.com/return'
      })
    });

    const data = await response.json();
    currentSessionId = data.sessionId;
    
    console.log('\n2. Task Generated!');
    console.log(`   Launch URL: ${data.url}`);
    
    console.log('\n3. Simulating the student submitting code inside CodePlay...');
    
    // Simulate submission after a brief pause
    setTimeout(async () => {
      try {
          const submitRes = await fetch(`${CODEPLAY_URL}/api/submit`, {
              method: 'POST',
              headers: { 
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${data.token}`
              },
              body: JSON.stringify({
                  workspaceId: data.workspaceId,
                  language: 'html',
                  filename: 'index.html',
                  taskId: data.taskId,
                  sessionId: data.sessionId,
                  userId: data.userId
              })
          });
          console.log(`   CodePlay /api/submit returned status: ${submitRes.status}`);
          console.log('\n4. Waiting for CodePlay to fire the webhook in the background...');
      } catch (submitErr) {
          console.error('Error submitting code:', submitErr.message);
      }
    }, 2000);

  } catch (error) {
    console.error('Error generating task:', error.message);
    process.exit(1);
  }
});
