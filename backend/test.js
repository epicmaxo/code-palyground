fetch('http://127.0.0.1:4000/api/workspaces', {method: 'POST'}).then(r => r.json()).then(async ws => { 
  await fetch('http://127.0.0.1:4000/api/workspaces/'+ws.id+'/files', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({filename: 'main.py', content: 'print("hello")'})}); 
  const r2 = await fetch('http://127.0.0.1:4000/api/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workspaceId: ws.id, language: 'python', filename: 'main.py' }) }); 
  console.log(await r2.json()); 
});
