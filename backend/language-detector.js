/**
 * language-detector.js
 * Detects programming language from:
 *   1. File extension (primary, most reliable)
 *   2. Shebang line (#!/usr/bin/env python3, etc.)
 *   3. Content patterns (imports, keywords, syntax)
 *
 * Returns a language key that matches LANGUAGE_CONFIG in docker.js
 */

'use strict';

// ─── Extension Map ────────────────────────────────────────────────────────────
const EXTENSION_MAP = {
  // Python
  '.py':   'python',
  '.pyw':  'python',
  '.pyi':  'python',

  // JavaScript
  '.js':   'javascript',
  '.mjs':  'javascript',
  '.cjs':  'javascript',
  '.jsx':  'javascript',

  // TypeScript
  '.ts':   'typescript',
  '.tsx':  'typescript',
  '.mts':  'typescript',
  '.cts':  'typescript',

  // C / C++
  '.c':    'c',
  '.h':    'c',
  '.cpp':  'cpp',
  '.cc':   'cpp',
  '.cxx':  'cpp',
  '.c++':  'cpp',
  '.hpp':  'cpp',
  '.hxx':  'cpp',

  // Go
  '.go':   'go',

  // Rust
  '.rs':   'rust',

  // Ruby
  '.rb':   'ruby',
  '.rake': 'ruby',
  '.gemspec': 'ruby',

  // Java
  '.java': 'java',

  // Kotlin
  '.kt':   'kotlin',
  '.kts':  'kotlin',

  // Scala
  '.scala': 'scala',
  '.sc':   'scala',

  // PHP
  '.php':  'php',
  '.php3': 'php',
  '.php4': 'php',
  '.php5': 'php',
  '.phtml':'php',

  // Swift
  '.swift':'swift',

  // C# 
  '.cs':   'csharp',

  // R
  '.r':    'r',
  '.R':    'r',
  '.Rmd':  'r',
  '.rmd':  'r',

  // Perl
  '.pl':   'perl',
  '.pm':   'perl',
  '.pod':  'perl',
  '.t':    'perl',

  // Lua
  '.lua':  'lua',

  // Shell / Bash
  '.sh':   'bash',
  '.bash': 'bash',
  '.zsh':  'bash',
  '.ksh':  'bash',

  // Haskell
  '.hs':   'haskell',
  '.lhs':  'haskell',

  // Elixir
  '.ex':   'elixir',
  '.exs':  'elixir',

  // Dart
  '.dart': 'dart',

  // Julia
  '.jl':   'julia',

  // Clojure
  '.clj':  'clojure',
  '.cljs': 'clojure',
  '.cljc': 'clojure',
  '.edn':  'clojure',

  // Nim
  '.nim':  'nim',

  // Fortran
  '.f':    'fortran',
  '.f90':  'fortran',
  '.f95':  'fortran',
  '.f03':  'fortran',
  '.for':  'fortran',
};

// ─── Shebang Map ─────────────────────────────────────────────────────────────
// Maps interpreter names found in shebang lines to language keys
const SHEBANG_MAP = {
  'python':  'python',
  'python2': 'python',
  'python3': 'python',
  'pypy':    'python',
  'pypy3':   'python',
  'node':    'javascript',
  'nodejs':  'javascript',
  'deno':    'typescript',
  'ruby':    'ruby',
  'jruby':   'ruby',
  'perl':    'perl',
  'perl5':   'perl',
  'perl6':   'perl',
  'php':     'php',
  'php5':    'php',
  'php7':    'php',
  'php8':    'php',
  'lua':     'lua',
  'lua5':    'lua',
  'bash':    'bash',
  'sh':      'bash',
  'zsh':     'bash',
  'ksh':     'bash',
  'fish':    'bash',
  'dash':    'bash',
  'Rscript': 'r',
  'r':       'r',
  'swift':   'swift',
  'groovy':  'groovy',
  'julia':   'julia',
  'elixir':  'elixir',
};

// ─── Content Pattern Map ──────────────────────────────────────────────────────
// Ordered list of [regex, language] pairs. First match wins.
// These are used as a fallback when extension and shebang don't resolve.
const CONTENT_PATTERNS = [
  // PHP — distinctive opening tag
  [/^\s*<\?php/i,                              'php'],

  // Python — common first-line patterns
  [/^(import|from)\s+\w+/m,                   'python'],
  [/^def\s+\w+\s*\(/m,                         'python'],
  [/^class\s+\w+(\(.*\))?:/m,                 'python'],
  [/^print\s*\(/m,                             'python'],
  [/^if\s+__name__\s*==\s*['"]__main__['"]/m, 'python'],

  // Go
  [/^package\s+\w+/m,                          'go'],
  [/^import\s+\(/m,                            'go'],
  [/^func\s+\w+\s*\(/m,                        'go'],

  // Rust
  [/^fn\s+main\s*\(\s*\)/m,                   'rust'],
  [/^use\s+std::/m,                            'rust'],
  [/^let\s+mut\s+/m,                           'rust'],

  // Java — must come before C# (similar syntax)
  [/^public\s+class\s+\w+/m,                  'java'],
  [/^import\s+java\./m,                        'java'],
  [/System\.out\.println/,                     'java'],

  // C#
  [/^using\s+System;?/m,                       'csharp'],
  [/Console\.WriteLine/,                       'csharp'],
  [/^namespace\s+\w+/m,                        'csharp'],

  // Kotlin
  [/^fun\s+main\s*\(/m,                        'kotlin'],
  [/\bprintln\s*\(/,                           'kotlin'],
  [/^import\s+kotlin\./m,                      'kotlin'],

  // Scala
  [/^object\s+\w+/m,                           'scala'],
  [/^import\s+scala\./m,                       'scala'],

  // Ruby
  [/^require\s+['"]/m,                         'ruby'],
  [/^puts\s+/m,                                'ruby'],
  [/\bdo\s*\|[^|]*\|/,                         'ruby'],
  [/^end$/m,                                   'ruby'],

  // Swift
  [/^import\s+Foundation/m,                   'swift'],
  [/^import\s+UIKit/m,                         'swift'],
  [/\bvar\s+\w+\s*:/,                          'swift'],
  [/\blet\s+\w+\s*:/,                          'swift'],

  // Haskell
  [/^module\s+\w+\s+where/m,                   'haskell'],
  [/^import\s+Data\./m,                        'haskell'],
  [/^main\s*::\s*IO\s*\(\)/m,                  'haskell'],

  // Elixir
  [/^defmodule\s+\w+/m,                        'elixir'],
  [/^def\s+\w+\s*do$/m,                        'elixir'],
  [/\bIO\.puts\b/,                             'elixir'],

  // Dart
  [/^void\s+main\s*\(\s*\)/m,                  'dart'],
  [/^import\s+'dart:/m,                        'dart'],

  // Julia
  [/^using\s+\w+/m,                            'julia'],
  [/^function\s+\w+\s*\(/m,                    'julia'],

  // Perl
  [/^use\s+strict;/m,                          'perl'],
  [/^use\s+warnings;/m,                        'perl'],
  [/\$\w+\s*=/,                                'perl'],

  // Lua
  [/^local\s+\w+\s*=/m,                        'lua'],
  [/\bprint\s*\(['"]/,                         'lua'],
  [/^function\s+\w+\s*\(/m,                    'lua'],

  // Bash/Shell
  [/^#!.*\b(bash|sh|zsh|ksh)\b/,              'bash'],
  [/\$\{\w+\}/,                               'bash'],
  [/^echo\s+/m,                               'bash'],

  // R
  [/^library\s*\(/m,                           'r'],
  [/<-\s+function\s*\(/,                       'r'],
  [/\bggplot\s*\(/,                            'r'],

  // C++ — must come before C (more specific headers)
  [/#include\s*<(iostream|vector|string|map|set|algorithm|memory)>/,  'cpp'],
  [/\bstd::/,                                  'cpp'],
  [/\bcout\s*<</,                              'cpp'],
  [/\bcin\s*>>/,                               'cpp'],

  // C
  [/#include\s*<(stdio|stdlib|string|math|time)\.h>/,  'c'],
  [/\bprintf\s*\(/,                            'c'],
  [/\bscanf\s*\(/,                             'c'],
  [/\bint\s+main\s*\(\s*(void|int|)\s*\)/,    'c'],

  // JavaScript
  [/\bconsole\.log\s*\(/,                      'javascript'],
  [/\brequire\s*\(['"]/,                       'javascript'],
  [/\bmodule\.exports\s*=/,                    'javascript'],
  [/=>\s*\{/,                                  'javascript'],

  // TypeScript
  [/:\s*(string|number|boolean|void|any)\b/,   'typescript'],
  [/\binterface\s+\w+\s*\{/,                   'typescript'],
  [/\btype\s+\w+\s*=/,                         'typescript'],
];

/**
 * Parse the shebang line from source code (first line starting with #!)
 * Returns the interpreter name or null.
 */
function parseShebang(content) {
  if (!content || !content.startsWith('#!')) return null;
  const firstLine = content.split('\n')[0];
  // e.g., #!/usr/bin/env python3  →  ['python3']
  //        #!/usr/bin/python      →  ['python']
  const parts = firstLine.replace('#!', '').trim().split(/\s+/);
  // Take the last part of the path (e.g. /usr/bin/python3 → python3)
  const interpreter = parts[parts.length - 1].split('/').pop();
  return interpreter || null;
}

/**
 * Detect language from filename extension.
 * @param {string} filename - e.g. "main.py", "src/app.tsx"
 * @returns {string|null} - language key or null
 */
function detectFromExtension(filename) {
  if (!filename) return null;
  const ext = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  return EXTENSION_MAP[ext] || null;
}

/**
 * Detect language from shebang line in file content.
 * @param {string} content
 * @returns {string|null} - language key or null
 */
function detectFromShebang(content) {
  const interpreter = parseShebang(content);
  if (!interpreter) return null;
  // Try exact match first, then strip version numbers (python3 → python)
  return SHEBANG_MAP[interpreter] || SHEBANG_MAP[interpreter.replace(/\d+$/, '')] || null;
}

/**
 * Detect language from content patterns (fallback heuristics).
 * @param {string} content
 * @returns {string|null} - language key or null
 */
function detectFromContent(content) {
  if (!content) return null;
  for (const [pattern, lang] of CONTENT_PATTERNS) {
    if (pattern.test(content)) return lang;
  }
  return null;
}

/**
 * Master detection function. Priority:
 *   1. File extension
 *   2. Shebang line
 *   3. Content patterns
 *   4. Default fallback: 'python'
 *
 * @param {string} filename
 * @param {string} [content] - optional file content for deeper analysis
 * @returns {{ language: string, confidence: 'extension'|'shebang'|'content'|'default' }}
 */
function detectLanguage(filename, content = '') {
  // 1. Extension
  const fromExt = detectFromExtension(filename);
  if (fromExt) return { language: fromExt, confidence: 'extension' };

  // 2. Shebang
  const fromShebang = detectFromShebang(content);
  if (fromShebang) return { language: fromShebang, confidence: 'shebang' };

  // 3. Content patterns
  const fromContent = detectFromContent(content);
  if (fromContent) return { language: fromContent, confidence: 'content' };

  // 4. Default
  return { language: 'python', confidence: 'default' };
}

/**
 * Returns the file extension normally associated with a language.
 * Useful for creating new files.
 * @param {string} language
 * @returns {string}
 */
function getDefaultExtension(language) {
  const defaults = {
    python:     '.py',
    javascript: '.js',
    typescript: '.ts',
    c:          '.c',
    cpp:        '.cpp',
    go:         '.go',
    rust:       '.rs',
    ruby:       '.rb',
    java:       '.java',
    kotlin:     '.kt',
    scala:      '.scala',
    php:        '.php',
    swift:      '.swift',
    csharp:     '.cs',
    r:          '.r',
    perl:       '.pl',
    lua:        '.lua',
    bash:       '.sh',
    haskell:    '.hs',
    elixir:     '.ex',
    dart:       '.dart',
    julia:      '.jl',
    clojure:    '.clj',
    nim:        '.nim',
    fortran:    '.f90',
  };
  return defaults[language] || '.txt';
}

module.exports = {
  detectLanguage,
  detectFromExtension,
  detectFromShebang,
  detectFromContent,
  getDefaultExtension,
  EXTENSION_MAP,
  SHEBANG_MAP,
};
