const WebSocket = require('ws');

async function testExecution() {
  console.log("Creating workspace...");
  
  const wsRes = await fetch('http://localhost:4000/api/workspaces', { method: 'POST' });
  const workspace = await wsRes.json();
  console.log("Workspace ID:", workspace.id);

  console.log("Saving main.py...");
  await fetch(`http://localhost:4000/api/workspaces/${workspace.id}/files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: 'main.py',
      content: 'import sys\nprint("EXECUTION TEST PASSED SUCCESSFULLY!")\nprint(f"Python version: {sys.version}")'
    })
  });

  console.log("Connecting to WebSocket terminal...");
  const socket = new WebSocket(`ws://localhost:4000/terminal?workspaceId=${workspace.id}&language=python`);
  
  socket.on('message', (data) => {
    console.log("TERMINAL OUTPUT:", data.toString().trim());
  });

  socket.on('close', () => {
    console.log("WebSocket closed. Test complete.");
    process.exit(0);
  });
  
  socket.on('error', (err) => {
    console.error("WebSocket Error:", err);
  });
}

testExecution().catch(console.error);
