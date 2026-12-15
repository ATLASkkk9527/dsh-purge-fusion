// /dsh-purge/status 的 skills 段：
// 缺目录是全新机器的正常状态（官方目录按需创建）→ 不报错，只标 skills_dir_missing；
// 只有「存在但不是目录」或真正读失败才进 skills_error。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSkill, skillsStatus } from '../lib/skills.js';

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'purge-skills-'));
}

// 隔离 $AGENTS_HOME/skills：本机可能有 244 个真实技能，不能让它们污染空目录断言。
async function withAgentsHome(fn) {
  const prev = process.env.DSH_AGENTS_HOME;
  const agentsHome = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-agents-'));
  process.env.DSH_AGENTS_HOME = agentsHome;
  try {
    return await fn(agentsHome);
  } finally {
    if (prev === undefined) delete process.env.DSH_AGENTS_HOME;
    else process.env.DSH_AGENTS_HOME = prev;
    fs.rmSync(agentsHome, { recursive: true, force: true });
  }
}

test('技能目录不存在时视为空目录，不报错', async () => {
  const home = tempHome();
  try {
    await withAgentsHome(async () => {
      const status = await skillsStatus(home);
      assert.deepEqual(status.skills, []);
      assert.equal(status.skills_error, '');
      assert.equal(status.skills_dir_missing, true);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('技能路径存在但不是目录时明确报错', async () => {
  const home = tempHome();
  try {
    await withAgentsHome(async () => {
      fs.writeFileSync(path.join(home, 'skills'), 'not a directory');
      const status = await skillsStatus(home);
      assert.match(status.skills_error, /not a directory/);
      // 非目录是「存在但坏了」，不是 missing。
      assert.equal(status.skills_dir_missing, false);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('技能目录可读时 skills_error 为空且能列出来', async () => {
  const home = tempHome();
  try {
    await withAgentsHome(async () => {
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
      assert.equal(status.skills[0].source, 'dsh');
      assert.equal(status.skills[0].readonly, false);
      assert.equal(status.skills[0].userInvocable, true);
      assert.equal(status.skills[0].modelInvocable, true);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('DSH 0.3.0：~/.agents/skills 的只读技能也会被列出（此前面板只扫 $DSH_HOME/skills 所以显示为空）', async () => {
  const home = tempHome();
  try {
    await withAgentsHome(async (agentsHome) => {
      const skillDir = path.join(agentsHome, 'skills', 'agent-demo');
      fs.mkdirSync(skillDir, { recursive: true });
      fs.writeFileSync(
        path.join(skillDir, 'SKILL.md'),
        ['---', 'name: agent-demo', 'description: from agents home', '---', '', 'body', ''].join('\n'),
      );
      const status = await skillsStatus(home);
      assert.equal(status.skills_error, '');
      assert.equal(status.skills_dir_missing, false);
      assert.equal(status.skills.length, 1);
      const item = status.skills[0];
      assert.equal(item.id, 'agent-demo');
      assert.equal(item.source, 'agents');
      assert.equal(item.readonly, true);
      assert.equal(item.description, 'from agents home');
      assert.match(item.path, /^\$AGENTS_HOME\/skills\/agent-demo\/SKILL\.md$/);
      assert.ok(item.userInvocable);
      assert.ok(item.modelInvocable);
      const full = await readSkill(home, 'agent-demo');
      assert.equal(full.id, 'agent-demo');
      assert.equal(full.content.includes('from agents home'), true);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('同名技能以 $DSH_HOME/skills 优先，$AGENTS_HOME/skills 不重复列出', async () => {
  const home = tempHome();
  try {
    await withAgentsHome(async (agentsHome) => {
      const names = [
        ['dsh', path.join(home, 'skills', 'dup')],
        ['agents', path.join(agentsHome, 'skills', 'dup')],
      ];
      for (const [src, dir] of names) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'SKILL.md'),
          ['---', 'name: dup', `description: ${src} copy`, '---', '', 'body', ''].join('\n'),
        );
      }
      const status = await skillsStatus(home);
      assert.equal(status.skills.length, 1);
      assert.equal(status.skills[0].source, 'dsh');
      const full = await readSkill(home, 'dup');
      assert.equal(full.path.startsWith(path.resolve(home)), true);
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
