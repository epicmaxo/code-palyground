// ================================================================
//  🏆  AI SUBMIT & EVALUATION DEMO
//  Shows the code evaluation/scoring system working live
//  Run:  node demo-scripts/demo-submit.js
// ================================================================

const BASE_URL = 'http://localhost:4000';

const c = {
  reset: '\x1b[0m', bold: '\x1b[1m', cyan: '\x1b[36m',
  green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m',
  magenta: '\x1b[35m', gray: '\x1b[90m', blue: '\x1b[34m',
  orange: '\x1b[38;5;214m',
};

async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE_URL}${path}`, opts);
  return res.json();
}

function scoreBar(score) {
  const filled  = Math.round(score / 5);
  const empty   = 20 - filled;
  const bar     = '█'.repeat(filled) + '░'.repeat(empty);
  const color   = score >= 90 ? c.green : score >= 70 ? c.yellow : c.red;
  return `${color}[${bar}] ${score}/100${c.reset}`;
}

function section(title) {
  console.log('');
  console.log(`${c.cyan}${'━'.repeat(62)}${c.reset}`);
  console.log(`${c.bold}${c.cyan}  ${title}${c.reset}`);
  console.log(`${c.cyan}${'━'.repeat(62)}${c.reset}`);
}

async function submitAndShow(label, workspaceId) {
  section(`Submitting: "${label}"`);
  console.log(`${c.gray}  ⏳ Sending to AI evaluator... (this may take a few seconds)${c.reset}`);

  const result = await api('POST', '/api/submit', {
    workspaceId,
    language: 'python',
    filename: 'main.py',
  });

  console.log('');
  console.log(`${c.bold}  📊 SCORE:  ${scoreBar(result.score)}${c.reset}`);
  console.log('');
  console.log(`${c.bold}${c.blue}  📝 Verdict:${c.reset}`);
  console.log(`${c.gray}  ${result.summary}${c.reset}`);

  if (result.failedAreas?.length) {
    console.log('');
    console.log(`${c.bold}${c.red}  ❌ Issues Found:${c.reset}`);
    result.failedAreas.forEach(f => console.log(`${c.red}    • ${f}${c.reset}`));
  }

  if (result.improvementAreas?.length) {
    console.log('');
    console.log(`${c.bold}${c.yellow}  💡 Improvements:${c.reset}`);
    result.improvementAreas.forEach(i => console.log(`${c.yellow}    • ${i}${c.reset}`));
  }

  return result.score;
}

async function runDemo() {
  console.log('');
  console.log(`${c.bold}${c.magenta}${'═'.repeat(62)}${c.reset}`);
  console.log(`${c.bold}${c.magenta}  🏆  AI CODE EVALUATOR DEMO — Strict Grading System${c.reset}`);
  console.log(`${c.bold}${c.magenta}${'═'.repeat(62)}${c.reset}`);

  // ── Scenario 1: BAD Code ───────────────────────────────────────
  const ws1 = await api('POST', '/api/workspaces', {});
  await api('POST', `/api/workspaces/${ws1.id}/files`, {
    filename: 'main.py',
    content: `# TODO: write fibonacci
x = input()
print(x)
`,
  });
  const score1 = await submitAndShow('Incomplete / Bad Code', ws1.id);

  // ── Scenario 2: DECENT Code ────────────────────────────────────
  const ws2 = await api('POST', '/api/workspaces', {});
  await api('POST', `/api/workspaces/${ws2.id}/files`, {
    filename: 'main.py',
    content: `def fibonacci(n):
    if n <= 0:
        return []
    seq = [0, 1]
    for i in range(2, n):
        seq.append(seq[i-1] + seq[i-2])
    return seq[:n]

print(fibonacci(10))
`,
  });
  const score2 = await submitAndShow('Decent Working Code', ws2.id);

  // ── Scenario 3: EXCELLENT Code ─────────────────────────────────
  const ws3 = await api('POST', '/api/workspaces', {});
  await api('POST', `/api/workspaces/${ws3.id}/files`, {
    filename: 'main.py',
    content: `"""
Fibonacci sequence generator with memoization.
Handles edge cases and provides both iterative and recursive solutions.
"""
from functools import lru_cache
from typing import List


@lru_cache(maxsize=None)
def fibonacci_recursive(n: int) -> int:
    """Return the nth Fibonacci number using memoized recursion. O(n) time, O(n) space."""
    if not isinstance(n, int) or n < 0:
        raise ValueError(f"Expected a non-negative integer, got: {n!r}")
    if n < 2:
        return n
    return fibonacci_recursive(n - 1) + fibonacci_recursive(n - 2)


def fibonacci_sequence(count: int) -> List[int]:
    """Return the first 'count' Fibonacci numbers. O(n) time, O(n) space."""
    if count <= 0:
        return []
    return [fibonacci_recursive(i) for i in range(count)]


if __name__ == "__main__":
    n = 15
    seq = fibonacci_sequence(n)
    print(f"First {n} Fibonacci numbers:")
    print(seq)
    print(f"Sum: {sum(seq)}")
    print(f"F(50) = {fibonacci_recursive(50):,}")
`,
  });
  const score3 = await submitAndShow('Excellent Production-Ready Code', ws3.id);

  // ── Summary ────────────────────────────────────────────────────
  console.log('');
  console.log(`${c.bold}${c.green}${'═'.repeat(62)}${c.reset}`);
  console.log(`${c.bold}${c.green}  📈  COMPARISON SUMMARY${c.reset}`);
  console.log(`${c.bold}${c.green}${'═'.repeat(62)}${c.reset}`);
  console.log(`${c.gray}  Bad code    : ${scoreBar(score1)}`);
  console.log(`${c.gray}  Decent code : ${scoreBar(score2)}`);
  console.log(`${c.gray}  Excellent   : ${scoreBar(score3)}`);
  console.log('');
  console.log(`${c.bold}${c.green}  🏁  DEMO COMPLETE — Evaluator is working perfectly!${c.reset}`);
  console.log(`${c.bold}${c.green}${'═'.repeat(62)}${c.reset}`);
  console.log('');
}

runDemo().catch(e => {
  console.error(`${c.red}💥 ${e.message}${c.reset}`);
  process.exit(1);
});
