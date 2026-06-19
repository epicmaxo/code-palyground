// ================================================================
//  🤖  AI CHAT DEMO — Shows AI pair programmer working live
//  Run:  node demo-scripts/demo-chat.js
// ================================================================

const BASE_URL = 'http://localhost:4000';

const c = {
  reset: '\x1b[0m', bold: '\x1b[1m', cyan: '\x1b[36m',
  green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m',
  magenta: '\x1b[35m', gray: '\x1b[90m', blue: '\x1b[34m',
};

async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE_URL}${path}`, opts);
  return res.json();
}

function divider(title, color = c.cyan) {
  console.log('');
  console.log(`${color}${'─'.repeat(60)}${c.reset}`);
  console.log(`${c.bold}${color}  ${title}${c.reset}`);
  console.log(`${color}${'─'.repeat(60)}${c.reset}`);
}

async function runChatDemo() {
  console.log('');
  console.log(`${c.bold}${c.magenta}${'═'.repeat(60)}${c.reset}`);
  console.log(`${c.bold}${c.magenta}  🤖  AI CHAT DEMO — Pair Programmer in Action${c.reset}`);
  console.log(`${c.bold}${c.magenta}${'═'.repeat(60)}${c.reset}`);

  // ── Step 1: Create workspace ─────────────────────────────────
  divider('STEP 1 — Spin up a workspace', c.cyan);
  const ws = await api('POST', '/api/workspaces', {});
  console.log(`${c.green}  ✅ Workspace ready: ${c.yellow}${ws.id}${c.reset}`);

  // ── Step 2: Save some buggy code ─────────────────────────────
  divider('STEP 2 — Save some buggy Python code', c.cyan);
  const buggyCode = `def fibonacci(n)
    if n <= 0:
        return []
    elif n == 1
        return [0]
    seq = [0, 1]
    for i in range(2, n):
        seq.append(seq[i-1] + seq[i-2])
    return seq

print(fibonacci(10)
`;
  await api('POST', `/api/workspaces/${ws.id}/files`, {
    filename: 'fibonacci.py',
    content: buggyCode,
  });
  console.log(`${c.green}  ✅ Saved fibonacci.py (with intentional bugs)${c.reset}`);
  console.log(`${c.gray}${buggyCode.split('\n').map(l => '      ' + l).join('\n')}${c.reset}`);

  // ── Step 3: Ask AI to fix it ──────────────────────────────────
  divider('STEP 3 — Ask the AI to find & fix the bugs', c.yellow);
  console.log(`${c.gray}  Sending chat message to AI...${c.reset}`);

  const chatRes = await api('POST', '/api/chat', {
    workspaceId: ws.id,
    filename: 'fibonacci.py',
    codeContent: buggyCode,
    prompt: 'This code has syntax errors. Can you find and fix all of them? Show me the corrected version.',
  });

  console.log('');
  console.log(`${c.bold}${c.blue}  🤖 AI Response:${c.reset}`);
  console.log('');
  // Pretty-print the markdown response
  const lines = (chatRes.response || 'No response').split('\n');
  for (const line of lines) {
    if (line.startsWith('```')) {
      console.log(`${c.yellow}  ${line}${c.reset}`);
    } else if (line.startsWith('#')) {
      console.log(`${c.bold}${c.cyan}  ${line}${c.reset}`);
    } else {
      console.log(`${c.gray}  ${line}${c.reset}`);
    }
  }

  // ── Step 4: Ask a follow-up question ─────────────────────────
  divider('STEP 4 — Follow-up: Ask for an explanation', c.yellow);
  const followUp = await api('POST', '/api/chat', {
    workspaceId: ws.id,
    filename: 'fibonacci.py',
    codeContent: buggyCode,
    prompt: 'What is the time complexity of this fibonacci function and how could I optimize it using memoization?',
  });

  console.log('');
  console.log(`${c.bold}${c.blue}  🤖 AI Response:${c.reset}`);
  console.log('');
  for (const line of (followUp.response || '').split('\n')) {
    console.log(`${c.gray}  ${line}${c.reset}`);
  }

  // ── Done ──────────────────────────────────────────────────────
  console.log('');
  console.log(`${c.bold}${c.green}${'═'.repeat(60)}${c.reset}`);
  console.log(`${c.bold}${c.green}  🏁  AI CHAT DEMO COMPLETE — Pair programmer works!${c.reset}`);
  console.log(`${c.bold}${c.green}${'═'.repeat(60)}${c.reset}`);
  console.log('');
}

runChatDemo().catch(e => {
  console.error(`${c.red}💥 ${e.message}${c.reset}`);
  process.exit(1);
});
