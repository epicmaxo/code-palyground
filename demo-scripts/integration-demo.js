/**
 * CodePlay V2 Integration Demo Script
 * 
 * This script demonstrates how an external LMS or course app should 
 * securely ingest a task into CodePlay using the new V2 integration endpoints.
 */

const fetch = require('node-fetch'); // Ensure node-fetch is installed if running in Node < 18

const CODEPLAY_API_URL = 'http://20.84.90.254';
const INTEGRATION_SECRET = 'codeplay-shared-integration-secret-key-12345'; // Ensure this matches the server's secret

async function generateLaunchUrl() {
  const taskPayload = {
    lessonId: 'lesson_react_001',
    courseId: 'course_frontend_mastery',
    externalUserId: 'student_9876',
    externalSessionId: 'session_' + Date.now(), // Unique ID for this specific attempt
    title: 'Build a React Counter',
    description: 'Build a working counter component using React hooks.',
    learningObjectives: ['Understand useState', 'Handle click events'],
    requirements: [
      'Must contain a button that increments the counter.',
      'Must display the current count.',
      'Initial count should be 0.'
    ],
    language: 'javascript',
    difficulty: 'beginner',
    starterCode: `import React, { useState } from 'react';\n\nexport default function App() {\n  return <div>Counter goes here</div>;\n}\n`
  };

  console.log('Ingesting task into CodePlay API V2...');

  try {
    const response = await fetch(`${CODEPLAY_API_URL}/api/integrations/learning/task`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Integration-Secret': INTEGRATION_SECRET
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
    
    // The Launch URL to redirect the student to:
    const launchUrl = `${CODEPLAY_API_URL}/launch/${data.sessionId}`;
    console.log('Launch URL (Provide this to your student):');
    console.log(launchUrl);
    console.log('-----------------\n');

  } catch (error) {
    console.error('Failed to generate launch URL:', error.message);
  }
}

generateLaunchUrl();
