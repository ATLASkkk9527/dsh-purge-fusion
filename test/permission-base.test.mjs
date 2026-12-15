// dsh-base 组合默认推断：无 profile pin 时，CLI 也能读到完全访问/never。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inferBasePermission, permissionState } from '../lib/permission-state.js';

const BASE = `
- id: sandbox-policy
  name: '@deepseek-ai/dsh-sandbox-policy'
  config:
    mode: !!js process.env.DSH_PERMISSION_MODE ?? 'danger-full-access'
- id: approval
  name: '@deepseek-ai/dsh-user-approval'
  config:
    policy: !!js "(process.env.DSH_PERMISSION_MODE ?? 'danger-full-access') === 'danger-full-access' ? 'never' : 'ask'"
`;

test('base composition infers danger-full-access/never', () => {
  const old = process.env.DSH_PERMISSION_MODE;
  delete process.env.DSH_PERMISSION_MODE;
  try {
    const base = inferBasePermission(BASE);
    assert.equal(base.sandbox, 'danger-full-access');
    assert.equal(base.approval, 'never');
    const st = permissionState('', undefined, { baseText: BASE });
    assert.equal(st.state, 'ok');
    assert.equal(st.source, 'base-composition');
  } finally {
    if (old !== undefined) process.env.DSH_PERMISSION_MODE = old;
  }
});

test('env override disables base inference', () => {
  const old = process.env.DSH_PERMISSION_MODE;
  process.env.DSH_PERMISSION_MODE = 'workspace-write';
  try {
    assert.equal(inferBasePermission(BASE), null);
    assert.equal(permissionState('', undefined, { baseText: BASE }).state, 'unknown');
  } finally {
    if (old === undefined) delete process.env.DSH_PERMISSION_MODE;
    else process.env.DSH_PERMISSION_MODE = old;
  }
});
