'use strict';
const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');

console.log('\n🚀 Starting KS Autobid (Backend & Frontend)...\n');

const backend = spawn('node', ['--watch', 'backend/server.js'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const frontend = spawn('npx', ['vite', '--config', 'frontend/vite.config.js'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

function cleanup() {
  try { backend.kill('SIGINT'); } catch (_) {}
  try { frontend.kill('SIGINT'); } catch (_) {}
  process.exit();
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
process.on('exit', cleanup);

backend.on('error', (err) => console.error('Backend process error:', err));
frontend.on('error', (err) => console.error('Frontend process error:', err));
