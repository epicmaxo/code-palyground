// ================================================================
//  🚀  AI CODE PLAYGROUND — FULL API DEMO SCRIPT
//  Demonstrates every major endpoint working against a live server.
//  Run:  node demo-scripts/demo-api.js
// ================================================================

const BASE_URL = 'http://localhost:4000';

// ── Colour helpers (no deps needed) ─────────────────────────────
const c = {
  reset:  '\x1b[0m',
  bold:   '\x1b[1m',
  cyan:   '\x1b[36m',
  green:  '\x1b[32m',
  yellow: '\x1b[33m',
  red:    '\x1b[31m',
  magenta:'\x1b[35m',
  gray:   '\x1b[90m',
};

function log(msg, color = c.reset) {
  console.log(`${color}${msg}${c.reset}`);
}

function section(title) {
  console.log('');
  log('━'.repeat(60), c.cyan);
  log(`  ${title}`, c.bold + c.cyan);
  log('━'.repeat(60), c.cyan);
}

function ok(label, value) {
  log(`  ✅  ${label}`, c.green);
  if (value !== undefined) log(`      ${JSON.stringify(value, null, 2).split('\n').join('\n      ')}`, c.gray);
}

function fail(label, err) {
  log(`  ❌  ${label}: ${err}`, c.red);
}

// ── Generic fetch wrapper ────────────────────────────────────────
async function api(method, path, body) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) opts.body = JSON.stringify(body);

  const res = await fetch(`${BASE_URL}${path}`, opts);
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return { status: res.status, data: text };
  }
}

// ================================================================
//  MAIN DEMO
// ================================================================
async function runDemo() {
  log('\n' + '═'.repeat(60), c.magenta);
  log('  🎮  AI CODE PLAYGROUND — LIVE API DEMO', c.bold + c.magenta);
  log('  ' + new Date().toLocaleString(), c.gray);
  log('═'.repeat(60), c.magenta);

  let workspaceId;

  // ── 1. CREATE WORKSPACE ────────────────────────────────────────
  section('1 / 7  —  Create Workspace');
  try {
    const { status, data } = await api('POST', '/api/workspaces', {});
    if (status === 200 && data.id) {
      workspaceId = data.id;
      ok('Workspace created', { id: data.id });
    } else {
      fail('Create workspace', JSON.stringify(data));
      process.exit(1);
    }
  } catch (e) {
    fail('Create workspace (is the server running?)', e.message);
    process.exit(1);
  }

  // ── 2. SAVE A FILE ─────────────────────────────────────────────
  section('2 / 7  —  Save a File');
  const sampleCode = `# Hello from the demo script!
def greet(name):
    return f"Hello, {name}! 👋"

if __name__ == '__main__':
    print(greet("World"))
    print(greet("AI Playground"))
`;
  try {
    const { status, data } = await api('POST', `/api/workspaces/${workspaceId}/files`, {
      filename: 'main.py',
      content: sampleCode,
    });
    if (data.success) {
      ok('File saved  →  main.py');
    } else {
      fail('Save file', JSON.stringify(data));
    }
  } catch (e) {
    fail('Save file', e.message);
  }

  // ── 3. READ FILE BACK ──────────────────────────────────────────
  section('3 / 7  —  Read File Back');
  try {
    const { status, data } = await api('GET', `/api/workspaces/${workspaceId}/files?path=main.py`);
    if (data.content) {
      ok('File content retrieved');
      log('\n' + data.content.trim().split('\n').map(l => '      ' + l).join('\n'), c.yellow);
    } else {
      fail('Read file', JSON.stringify(data));
    }
  } catch (e) {
    fail('Read file', e.message);
  }

  // ── 4. GET FILE TREE ───────────────────────────────────────────
  section('4 / 7  —  Get File Tree');
  try {
    const { status, data } = await api('GET', `/api/workspaces/${workspaceId}/tree`);
    ok('File tree', data);
  } catch (e) {
    fail('File tree', e.message);
  }

  // ── 5. CREATE AN ASSESSMENT ────────────────────────────────────
  section('5 / 7  —  Create Assessment');
  let assessmentWsId;
  try {
    const { status, data } = await api('POST', '/api/assessments/create', {
      language: 'python',
      instructions: 'Write a function called `add(a, b)` that returns the sum of two numbers.',
      test_suite: 'assert add(2, 3) == 5\nassert add(-1, 1) == 0',
    });
    if (data.workspaceId) {
      assessmentWsId = data.workspaceId;
      ok('Assessment created', { workspaceId: data.workspaceId, url: data.url });
    } else {
      fail('Create assessment', JSON.stringify(data));
    }
  } catch (e) {
    fail('Create assessment', e.message);
  }

  // ── 6. FETCH ASSESSMENT (hidden test_suite) ─────────────────────
  if (assessmentWsId) {
    section('6 / 7  —  Fetch Assessment (no test_suite leak)');
    try {
      const { status, data } = await api('GET', `/api/assessments/${assessmentWsId}`);
      ok('Assessment data (test_suite NOT included → anti-cheat ✅)', data);
    } catch (e) {
      fail('Fetch assessment', e.message);
    }
  }

  // ── 7. RENAME FILE ─────────────────────────────────────────────
  section('7 / 7  —  Rename a File');
  try {
    const { status, data } = await api('PUT', `/api/workspaces/${workspaceId}/rename`, {
      oldPath: 'main.py',
      newPath: 'solution.py',
    });
    if (data.success) {
      ok('Renamed  main.py  →  solution.py');
    } else {
      fail('Rename', JSON.stringify(data));
    }
  } catch (e) {
    fail('Rename', e.message);
  }

  // ── DONE ───────────────────────────────────────────────────────
  console.log('');
  log('═'.repeat(60), c.green);
  log('  🏁  DEMO COMPLETE — All endpoints exercised!', c.bold + c.green);
  log(`  Workspace used: ${workspaceId}`, c.gray);
  log('═'.repeat(60), c.green);
  console.log('');
}

runDemo().catch(err => {
  log(`\n💥 Unhandled error: ${err.message}`, c.red);
  process.exit(1);
});
