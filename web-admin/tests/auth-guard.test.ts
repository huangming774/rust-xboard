import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isAdminProtectedUrl,
  shouldClearAdminSessionOnResponse,
} from '../src/api/auth-guard.ts';

test('isAdminProtectedUrl only matches authenticated admin v2 endpoints', () => {
  assert.equal(isAdminProtectedUrl('/api/v1/guest/comm/config'), false);
  assert.equal(isAdminProtectedUrl('https://panel.example.com/api/v1/guest/comm/config'), false);
  assert.equal(isAdminProtectedUrl('/api/v1/passport/auth/login'), false);
  assert.equal(isAdminProtectedUrl('/api/v2/passport/auth/login'), false);
  assert.equal(isAdminProtectedUrl('/api/v2/admin/order/fetch'), true);
  assert.equal(isAdminProtectedUrl('https://panel.example.com/api/v2/secret-path/order/paid'), true);
  assert.equal(isAdminProtectedUrl('/api/v2/secret-path/stat/getOverride'), true);
});

test('shouldClearAdminSessionOnResponse ignores guest 403 and HTML WAF 403', () => {
  // Public guest endpoint blocked by WAF/proxy with 403 (JSON or HTML) must NOT log out admin
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v1/guest/comm/config', 403, 'application/json'),
    false,
  );
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v1/guest/comm/config', 403, 'text/html; charset=utf-8'),
    false,
  );
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v1/guest/comm/config', 401, 'application/json'),
    false,
  );

  // HTML WAF 403 on a protected admin route must NOT clear admin session
  assert.equal(
    shouldClearAdminSessionOnResponse(
      '/api/v2/admin-e2e/order/fetch',
      403,
      'text/html; charset=utf-8',
    ),
    false,
  );

  // Real backend JSON 403 or 401 on protected admin route MUST clear admin session
  assert.equal(
    shouldClearAdminSessionOnResponse(
      '/api/v2/admin-e2e/order/fetch',
      403,
      'application/json; charset=utf-8',
    ),
    true,
  );
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v2/admin-e2e/order/fetch', 401, null),
    true,
  );

  // Non-auth errors on protected admin routes do not clear session
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v2/admin-e2e/order/fetch', 500, 'application/json'),
    false,
  );
  assert.equal(
    shouldClearAdminSessionOnResponse('/api/v2/admin-e2e/order/fetch', 200, 'application/json'),
    false,
  );
});
