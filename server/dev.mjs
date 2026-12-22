#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const bridge = spawn(process.execPath, [path.join(__dirname, 'index.mjs'), '--bridge-only', '--port', '8899'], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
});

const viteBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const vite = spawn(viteBin, ['vite'], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const cleanup = () => {
  bridge.kill('SIGTERM');
  vite.kill('SIGTERM');
  process.exit(0);
};

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
bridge.on('exit', () => vite.kill('SIGTERM'));
vite.on('exit', () => bridge.kill('SIGTERM'));
