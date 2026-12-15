// /dsh-purge/status 的 skills 段：
// 缺目录是全新机器的正常状态（官方目录按需创建）→ 不报错，只标 skills_dir_missing；
// 只有「存在但不是目录」或真正读失败才进 skills_error。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { skillsStatus } from '../lib/skills.js';

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'purge-skills-'));
}

test('技能目录不存在时视为空目录，不报错', async () => {
  const home = tempHome();
  try {
    const status = await skillsStatus(home);
    assert.deepEqual(status.skills, []);
    assert.equal(status.skills_error, '');
    assert.equal(status.skills_dir_missing, true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('技能路径存在但不是目录时明确报错', async () => {
  const home = tempHome();
  try {
    fs.writeFileSync(path.join(home, 'skills'), 'not a directory');
    const status = await skillsStatus(home);
    assert.match(status.skills_error, /not a directory/);
    assert.equal(status.skills_dir_missing, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('技能目录可读时 skills_error 为空且能列出来', async () => {
  const home = tempHome();
  try {
    const dir = path.join(home, 'skills');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'demo.md'),
      ['---', 'name: demo', 'description: fixture skill', '---', '', 'body', ''].join('\n'),
    );
    const status = await skillsStatus(home);
    assert.equal(status.skills_error, '');
    assert.equal(status.skills_dir_missing, false);
    assert.ok(Array.isArray(status.skills));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
