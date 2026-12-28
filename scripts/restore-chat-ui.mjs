#!/usr/bin/env node
// Opt-in only. Read one owner-maintained draft asset, never a public release or a CLI login file.
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const repo = 'wangyePHD/pi-roam-plugins';
const name = 'tswy.chat-ui.quota.json';
const dir = join(homedir(), '.config/pi/server/default');
const dest = join(dir, name);
const gh = (...args) => execFileSync('gh', ['api', '--hostname', 'github.com', ...args], {
  encoding: 'utf8', maxBuffer: 128 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
});

function restore() {
  const release = JSON.parse(gh(`repos/${repo}/releases/500482649`));
  if (!release.draft || release.tag_name !== 'chat-ui-private-binding-v1') throw Error();
  const asset = release.assets.find(a => a.name === name && a.state === 'uploaded');
  if (!asset || !Number.isSafeInteger(asset.id) || asset.size > 1024) throw Error();
  const data = gh(`repos/${repo}/releases/assets/${asset.id}`, '-H', 'Accept: application/octet-stream');
  const cfg = JSON.parse(data);
  if (Object.keys(cfg).sort().join(',') !== 'account,provider' ||
      typeof cfg.account !== 'string' || !/^[a-f0-9]{64}$/.test(cfg.account) ||
      typeof cfg.provider !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(cfg.provider)) throw Error();
  if (existsSync(dest)) {
    const current = JSON.parse(readFileSync(dest, 'utf8'));
    if (current.provider === cfg.provider && current.account === cfg.account) {
      console.log('配置已存在且绑定一致，未修改。');
    } else {
      console.error('本机已有不同的配置，已停止，未覆盖。请核对本机的提供方 ID 和账号。');
      process.exitCode = 1;
    }
    return;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.${name}.${randomUUID()}`);
  writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
  try { linkSync(tmp, dest); } finally { unlinkSync(tmp); }
  console.log('已恢复 ~/.config/pi/server/default/tswy.chat-ui.quota.json（600）。请检查该 Mac 上的 Codex 登录和提供方 ID。');
}
try { restore(); } catch {
  console.error('未能恢复。请确认 gh 已登录有仓库写权限的 GitHub 账号、草稿仍在、配置格式和目标目录有效。不会覆盖已有配置。');
  process.exitCode = 1;
}
