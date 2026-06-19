const { detectLanguage } = require('./backend/language-detector');
const tests = [
  ['main.py', ''],
  ['app.js', ''],
  ['index.ts', ''],
  ['Main.java', ''],
  ['main.cpp', ''],
  ['main.c', ''],
  ['main.go', ''],
  ['main.rs', ''],
  ['script.rb', ''],
  ['app.cs', ''],
  ['main.kt', ''],
  ['index.php', ''],
  ['Main.swift', ''],
  ['script.sh', ''],
  ['main.dart', ''],
  ['script', 'console.log("hello")'],
  ['run', '#!/usr/bin/python3\nprint("hi")'],
  ['mystery', '#include <iostream>\nint main() { return 0; }'],
];
console.log('File'.padEnd(14), 'Language'.padEnd(14), 'Confidence');
console.log('-'.repeat(46));
for (const [f, c] of tests) {
  const r = detectLanguage(f, c);
  console.log(f.padEnd(14), r.language.padEnd(14), r.confidence);
}
