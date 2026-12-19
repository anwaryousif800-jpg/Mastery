import fs from 'fs';
import path from 'path';

const root = process.cwd();
const errors = [];

function checkFileExists(rel) {
  if (!fs.existsSync(path.join(root, rel))) {
    errors.push(`Missing required file: ${rel}`);
  }
}

function scanDir(dir, exts, callback) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'android'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scanDir(full, exts, callback);
    else if (exts.some((e) => entry.name.endsWith(e))) callback(full);
  }
}

// 1. Verify .gitignore protects .env files and Android keystores
const gitignorePath = path.join(root, '.gitignore');
if (!fs.existsSync(gitignorePath)) {
  errors.push('Missing .gitignore');
} else {
  const gi = fs.readFileSync(gitignorePath, 'utf-8');
  if (!gi.includes('.env')) errors.push('.gitignore must ignore .env* files');
  if (!gi.includes('key.properties')) errors.push('.gitignore must ignore android/key.properties');
  if (!gi.includes('.jks')) errors.push('.gitignore must ignore *.jks keystores');
}

// 2. Scan src/ for forbidden secrets or raw HTML injection
scanDir(path.join(root, 'src'), ['.ts', '.tsx', '.js', '.jsx'], (filePath) => {
  const content = fs.readFileSync(filePath, 'utf-8');
  const rel = path.relative(root, filePath);

  if (/GEMINI_API_KEY|service_role|PRIVATE_KEY|sk-[a-zA-Z0-9]{20,}|sk_live_/.test(content)) {
    errors.push(`Potential secret reference in frontend file: ${rel}`);
  }
  if (/from\s+['"]@google\/genai['"]/.test(content)) {
    errors.push(`Client file must not import @google/genai directly: ${rel}`);
  }
  if (content.includes('dangerouslySetInnerHTML')) {
    errors.push(`Avoid dangerouslySetInnerHTML in: ${rel}`);
  }
});

// 3. Verify server.ts has no wildcard CORS and has rate limiting
const serverPath = path.join(root, 'server.ts');
if (fs.existsSync(serverPath)) {
  const server = fs.readFileSync(serverPath, 'utf-8');
  if (/Access-Control-Allow-Origin['"]?\s*,\s*['"]\*['"]/.test(server)) {
    errors.push('server.ts must not use wildcard CORS (*)');
  }
  if (!server.includes('ALLOWED_ORIGINS')) {
    errors.push('server.ts must enforce ALLOWED_ORIGINS allowlist');
  }
  if (!server.includes('createRateLimiter')) {
    errors.push('server.ts must apply rate limiting');
  }
} else {
  errors.push('Missing server.ts');
}

// 4. Verify required governance docs exist
[
  'firestore.rules',
  'firebase-blueprint.json',
  'docs/BACKLOG.md',
  'docs/REVIEW_CHECKLIST.md',
  'docs/OBSERVABILITY.md',
  'docs/ROLLBACK.md',
  'docs/ENVIRONMENTS.md',
  'docs/LAUNCH_CHECKLIST_15.md',
].forEach(checkFileExists);

if (errors.length > 0) {
  console.error('Security check failed:');
  for (const e of errors) console.error(' -', e);
  process.exit(1);
}

console.log('Security check passed: zero issues found.');
