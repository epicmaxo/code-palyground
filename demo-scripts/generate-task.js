const API_URL = 'http://20.84.90.254/api/tasks';

async function generateLaunchUrl() {
  const taskPayload = {
    title: 'Build a Calculator',
    description: 'Build a working calculator in HTML, CSS, and JS.',
    criteria: 'Must handle basic operations like addition, subtraction, multiplication, and division.',
    userId: 'student_' + Math.floor(Math.random() * 10000),
    taskId: 'task_calc_001',
    // Leave workspaceId null to have the backend auto-generate one for this student
    workspaceId: null,
    sessionId: 'session_' + Date.now(),
    
    // Webhook and Redirection Integrations
    callbackUrl: 'https://webhook.site/your-webhook-id',
    returnUrl: 'https://your-lms-platform.com/course/123/continue'
  };

  console.log('Sending task to CodePlay API...');

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(taskPayload)
    });

    if (!response.ok) {
      throw new Error(`API returned ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    console.log('\n--- SUCCESS ---');
    console.log('Generated Task ID:', data.taskId);
    console.log('Generated Workspace ID:', data.workspaceId);
    console.log('Launch URL:');
    console.log(data.url);
    console.log('-----------------\n');
    
    console.log('Provide the Launch URL above to your student.');

  } catch (error) {
    console.error('Failed to generate launch URL:', error.message);
  }
}

generateLaunchUrl();
