const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const { createApp } = require('../mockServer');

async function startTestServer(t, logger = { log() {} }, mockData) {
  const server = createApp(mockData, logger).listen(0, '127.0.0.1');
  await once(server, 'listening');

  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  return `http://127.0.0.1:${server.address().port}`;
}

async function postLogin(baseUrl, username, password) {
  return fetch(`${baseUrl}/iamApi/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password }),
  });
}

async function postRefresh(baseUrl, refreshToken) {
  return fetch(`${baseUrl}/iamApi/refreshToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refreshToken }),
  });
}

async function postLogoutEverywhere(baseUrl) {
  return fetch(`${baseUrl}/iamApi/logoutEverywhere`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
}

async function postRegistration(baseUrl, requestData) {
  return fetch(`${baseUrl}/iamApi/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestData),
  });
}

async function getAccountSummary(baseUrl, accessToken) {
  return fetch(`${baseUrl}/iamApi/account`, {
    headers: accessToken ? { Cookie: `accessToken=${accessToken}` } : {},
  });
}

async function getSessionStatus(baseUrl, accessToken) {
  return fetch(`${baseUrl}/iamApi/sessionStatus`, {
    headers: { Cookie: `accessToken=${accessToken}` },
  });
}

async function postAccountTier(baseUrl, accessToken, tier) {
  return fetch(`${baseUrl}/iamApi/account/tier`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Cookie: `accessToken=${accessToken}` } : {}),
    },
    body: JSON.stringify({ tier }),
  });
}

async function postAccountUser(baseUrl, action, accessToken, requestData = {}) {
  return fetch(`${baseUrl}/iamApi/account/users/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Cookie: `accessToken=${accessToken}` } : {}),
    },
    body: JSON.stringify(requestData),
  });
}

async function postAccountAdditionalCost(baseUrl, action, accessToken, requestData = {}) {
  return fetch(`${baseUrl}/iamApi/account/additionalCosts/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Cookie: `accessToken=${accessToken}` } : {}),
    },
    body: JSON.stringify(requestData),
  });
}

async function getStep4Resource(baseUrl, resource, accessToken) {
  return fetch(`${baseUrl}/iamApi/${resource}`, {
    headers: accessToken ? { Cookie: `accessToken=${accessToken}` } : {},
  });
}

async function postStep4Resource(baseUrl, resource, action, accessToken, requestData = {}) {
  return fetch(`${baseUrl}/iamApi/${resource}/${action}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Cookie: `accessToken=${accessToken}` } : {}),
    },
    body: JSON.stringify(requestData),
  });
}

test('root detail management persists edits and protects management endpoints', async (t) => {
  const baseUrl = await startTestServer(t);
  const owner = 'owner-access-token';
  const employee = 'employee-access-token';
  const list = await getStep4Resource(baseUrl, 'details/management', owner);
  const details = await list.json();
  const [detail] = details;
  assert.equal(list.status, 200);
  assert.equal(details.length, 100);
  assert.equal(new Set(details.map((item) => item.id)).size, 100);
  assert.equal(detail.id, 'root-detail-1');
  const bad = await postStep4Resource(baseUrl, 'details/management', 'update', owner, { ...detail, name: ' ' });
  assert.equal(bad.status, 400);
  const missing = await postStep4Resource(baseUrl, 'details/management', 'update', owner, { ...detail, id: 'missing' });
  assert.equal(missing.status, 404);
  const forbidden = await postStep4Resource(baseUrl, 'details/management', 'update', employee, detail);
  assert.equal(forbidden.status, 403);
  assert.equal((await getStep4Resource(baseUrl, 'details/management', employee)).status, 403);
  assert.equal((await getStep4Resource(baseUrl, 'details/management')).status, 401);
  const updated = { ...detail, name: 'Final cleanup', notes: 'Remove debris.' };
  const response = await postStep4Resource(baseUrl, 'details/management', 'update', owner, updated);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), updated);
  const employeeCatalog = await getStep4Resource(baseUrl, 'details', employee);
  assert.equal(employeeCatalog.status, 200);
  assert.deepEqual(await employeeCatalog.json(), [updated, ...details.slice(1)]);
  for (const token of ['manager-access-token', 'webadmin-access-token']) {
    const managed = await getStep4Resource(baseUrl, 'details/management', token);
    assert.equal(managed.status, 200);
    assert.deepEqual(await managed.json(), [updated, ...details.slice(1)]);
    assert.equal((await postStep4Resource(baseUrl, 'details/management', 'update', token, updated)).status, 200);
  }
});

test('accepts the Playwright account only with its matching password', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'playwright@a.com', 'Playwright123!');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: 'playwright-test-token' });
  const accessTokenCookie = response.headers.get('set-cookie');
  assert.match(accessTokenCookie, /^accessToken=playwright-test-access-token;/);
  assert.match(accessTokenCookie, /HttpOnly/i);
  assert.match(accessTokenCookie, /Secure/i);
  assert.match(accessTokenCookie, /SameSite=None/i);
});

test('allows the Playwright proxy to issue a local HTTP-compatible HttpOnly cookie', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/iamApi/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-E2E-Insecure-Cookie': 'true',
    },
    body: new URLSearchParams({
      username: 'playwright@a.com',
      password: 'Playwright123!',
    }),
  });

  assert.equal(response.status, 200);
  const accessTokenCookie = response.headers.get('set-cookie');
  assert.match(accessTokenCookie, /HttpOnly/i);
  assert.doesNotMatch(accessTokenCookie, /Secure/i);
  assert.match(accessTokenCookie, /SameSite=Lax/i);
});

test('expires the access token cookie when logging out', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/iamApi/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });

  assert.equal(response.status, 200);
  const accessTokenCookie = response.headers.get('set-cookie');
  assert.match(accessTokenCookie, /^accessToken=;/);
  assert.match(accessTokenCookie, /Expires=Thu, 01 Jan 1970/i);
  assert.match(accessTokenCookie, /HttpOnly/i);
  assert.match(accessTokenCookie, /Secure/i);
});

test('expires the access token cookie when logging out everywhere', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogoutEverywhere(baseUrl);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});
  const accessTokenCookie = response.headers.get('set-cookie');
  assert.match(accessTokenCookie, /^accessToken=;/);
  assert.match(accessTokenCookie, /Expires=Thu, 01 Jan 1970/i);
  assert.match(accessTokenCookie, /HttpOnly/i);
  assert.match(accessTokenCookie, /Secure/i);
});

test('rotates the refresh token and issues a secure access-token cookie', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRefresh(baseUrl, 'playwright-refresh-token');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: 'rotated-refresh-token' });
  const accessTokenCookie = response.headers.get('set-cookie');
  assert.match(accessTokenCookie, /^accessToken=refreshed-access-token;/);
  assert.match(accessTokenCookie, /HttpOnly/i);
  assert.match(accessTokenCookie, /Secure/i);
  assert.match(accessTokenCookie, /SameSite=None/i);
});

test('rejects an expired refresh token', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRefresh(baseUrl, 'expired-refresh-token');

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { errorCode: 0 });
});

test('can simulate a malformed successful refresh response', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRefresh(baseUrl, 'malformed-refresh-token');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});
});

test('allows credentialed requests from the local Angular origin', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await fetch(`${baseUrl}/iamApi/login`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://127.0.0.1:4200',
      'Access-Control-Request-Method': 'POST',
    },
  });

  assert.equal(response.headers.get('access-control-allow-origin'), 'http://127.0.0.1:4200');
  assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  assert.match(response.headers.get('access-control-expose-headers') || '', /X-Conversation-ID/i);
});

test('adds a conversation ID to matched and unmatched API responses', async (t) => {
  const baseUrl = await startTestServer(t);
  const success = await postLogin(baseUrl, 'success@a.com', 'any-password');
  const failure = await postLogin(baseUrl, 'unknown@a.com', 'any-password');

  const successConversationId = success.headers.get('x-conversation-id');
  const failureConversationId = failure.headers.get('x-conversation-id');
  assert.ok(successConversationId);
  assert.ok(failureConversationId);
  assert.notEqual(successConversationId, failureConversationId);
});

test('rejects an incorrect password for the Playwright account', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'playwright@a.com', 'WrongPassword123!');

  assert.equal(response.status, 401);
});

test('returns a successful login response without a refresh token when configured', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'noRefreshToken@a.com', 'any-password');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {});
});

test('returns a successful login response with a blank refresh token when configured', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'blankRefreshToken@a.com', 'any-password');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: '  ' });
});

test('matches protected API scenarios by the access-token cookie', async (t) => {
  const mockData = {
    'iamApi/sessionStatus': {
      requestMethod: 'GET',
      dataType: 'json',
      scenarios: [
        {
          description: 'authenticated session',
          trigger: { cookies: { accessToken: 'valid-access-token' } },
          response: { status: 200, responseData: { status: 'active' } },
        },
        {
          description: 'unauthenticated session',
          trigger: {},
          response: { status: 401, responseData: { errorCode: 0 } },
        },
      ],
    },
  };
  const baseUrl = await startTestServer(t, undefined, mockData);

  const authenticated = await fetch(`${baseUrl}/iamApi/sessionStatus`, {
    headers: { Cookie: 'accessToken=valid-access-token' },
  });
  const unauthenticated = await fetch(`${baseUrl}/iamApi/sessionStatus`);

  assert.equal(authenticated.status, 200);
  assert.deepEqual(await authenticated.json(), { status: 'active' });
  assert.equal(unauthenticated.status, 401);
  assert.deepEqual(await unauthenticated.json(), { errorCode: 0 });
});

test('requires a valid access-token cookie for the simulated session status', async (t) => {
  const baseUrl = await startTestServer(t);

  const validSession = await fetch(`${baseUrl}/iamApi/sessionStatus`, {
    headers: { Cookie: 'accessToken=playwright-test-access-token' },
  });
  const expiredSession = await fetch(`${baseUrl}/iamApi/sessionStatus`, {
    headers: { Cookie: 'accessToken=stale-access-token' },
  });
  const missingSession = await fetch(`${baseUrl}/iamApi/sessionStatus`);

  assert.equal(validSession.status, 200);
  assert.deepEqual(await validSession.json(), { status: 'active' });
  assert.equal(validSession.headers.get('cache-control'), 'no-store');
  assert.equal(expiredSession.status, 401);
  assert.equal(expiredSession.headers.get('cache-control'), 'no-store');
  assert.equal(missingSession.status, 401);
});

test('returns account summary for each supported role and requires a session', async (t) => {
  const baseUrl = await startTestServer(t);
  const roles = [
    ['owner-access-token', 'owner'],
    ['manager-access-token', 'manager'],
    ['employee-access-token', 'employee'],
    ['webadmin-access-token', 'webAdministrator'],
  ];

  for (const [accessToken, role] of roles) {
    const response = await getAccountSummary(baseUrl, accessToken);
    const account = await response.json();

    assert.equal(response.status, 200);
    assert.equal(account.role, role);
    assert.equal(account.annualProposalAllowance, 200);
    assert.equal(account.annualProposalsUsed, 12);
    assert.equal(account.subscriptionAnniversary, '2027-03-01');
  }

  const unauthenticated = await getAccountSummary(baseUrl);
  assert.equal(unauthenticated.status, 401);
});

test('returns account allowance and anniversary boundary fixtures', async (t) => {
  const baseUrl = await startTestServer(t);
  const cases = [
    { token: 'small-near-limit-access-token', tier: 'small', allowance: 200, used: 199 },
    {
      token: 'small-at-limit-access-token',
      tier: 'small',
      allowance: 200,
      used: 200,
      anniversary: '2027-03-01',
    },
    { token: 'medium-near-limit-access-token', tier: 'medium', allowance: 500, used: 499 },
    { token: 'medium-at-limit-access-token', tier: 'medium', allowance: 500, used: 500 },
    { token: 'large-near-limit-access-token', tier: 'large', allowance: 1000, used: 999 },
    { token: 'large-at-limit-access-token', tier: 'large', allowance: 1000, used: 1000 },
    {
      token: 'anniversary-on-access-token',
      tier: 'small',
      allowance: 200,
      used: 0,
      anniversary: '2027-03-01',
    },
    {
      token: 'anniversary-after-access-token',
      tier: 'small',
      allowance: 200,
      used: 1,
      anniversary: '2028-03-01',
    },
  ];

  for (const boundaryCase of cases) {
    const response = await getAccountSummary(baseUrl, boundaryCase.token);
    const account = await response.json();

    assert.equal(response.status, 200, boundaryCase.token);
    assert.equal(account.tier, boundaryCase.tier);
    assert.equal(account.annualProposalAllowance, boundaryCase.allowance);
    assert.equal(account.annualProposalsUsed, boundaryCase.used);
    assert.equal(account.subscriptionAnniversary, boundaryCase.anniversary || '2027-03-01');
  }
});

test('role-specific login accounts issue cookies accepted by the account-settings API', async (t) => {
  const baseUrl = await startTestServer(t);
  const accounts = [
    { username: 'owner@a.com', role: 'owner', token: 'owner-access-token' },
    { username: 'manager@a.com', role: 'manager', token: 'manager-access-token' },
    { username: 'employee@a.com', role: 'employee', token: 'employee-access-token' },
    { username: 'webadmin@a.com', role: 'webAdministrator', token: 'webadmin-access-token' },
  ];

  for (const account of accounts) {
    const login = await postLogin(baseUrl, account.username, 'Playwright123!');
    assert.equal(login.status, 200);
    assert.match(login.headers.get('set-cookie') || '', new RegExp(`accessToken=${account.token};`));

    const sessionStatus = await getSessionStatus(baseUrl, account.token);
    assert.equal(sessionStatus.status, 200);
    assert.deepEqual(await sessionStatus.json(), { status: 'active' });

    const summary = await getAccountSummary(baseUrl, account.token);
    assert.equal(summary.status, 200);
    assert.equal((await summary.json()).role, account.role);
  }
});

test('allows Owner and Web Administrator tier changes but denies Manager and Employee', async (t) => {
  const baseUrl = await startTestServer(t);
  const allowed = [
    ['owner-access-token', 'owner'],
    ['webadmin-access-token', 'webAdministrator'],
  ];

  for (const [accessToken, role] of allowed) {
    const response = await postAccountTier(baseUrl, accessToken, 'medium');
    const account = await response.json();

    assert.equal(response.status, 200);
    assert.equal(account.role, role);
    assert.equal(account.tier, 'medium');
    assert.equal(account.annualProposalAllowance, 500);
  }

  for (const accessToken of ['manager-access-token', 'employee-access-token']) {
    const response = await postAccountTier(baseUrl, accessToken, 'medium');
    assert.equal(response.status, 403);
  }

  const unauthenticated = await postAccountTier(baseUrl, undefined, 'medium');
  assert.equal(unauthenticated.status, 401);
});

test('lists account users for every role and requires a session', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const accessToken of [
    'owner-access-token',
    'manager-access-token',
    'employee-access-token',
    'webadmin-access-token',
  ]) {
    const response = await fetch(`${baseUrl}/iamApi/account/users`, {
      headers: { Cookie: `accessToken=${accessToken}` },
    });
    const users = await response.json();

    assert.equal(response.status, 200);
    assert.equal(users.length, 2);
    assert.deepEqual(users.map(({ role }) => role), ['manager', 'employee']);
  }

  const unauthenticated = await fetch(`${baseUrl}/iamApi/account/users`);
  assert.equal(unauthenticated.status, 401);
});

test('creates and updates account users without implying invitation emails', async (t) => {
  const baseUrl = await startTestServer(t);
  const created = await postAccountUser(baseUrl, 'add', 'owner-access-token', {
    email: 'added@example.com',
    role: 'manager',
  });

  assert.equal(created.status, 200);
  assert.deepEqual(await created.json(), {
    id: 'added-user-1',
    email: 'added@example.com',
    role: 'manager',
    enabled: true,
  });

  const updated = await postAccountUser(baseUrl, 'update', 'owner-access-token', {
    id: 'added-user-1',
    role: 'manager',
    enabled: false,
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).enabled, false);

  const invalid = await postAccountUser(baseUrl, 'add', 'owner-access-token', {
    email: '',
    role: 'owner',
  });
  assert.equal(invalid.status, 400);

  const serverError = await postAccountUser(baseUrl, 'add', 'owner-access-token', {
    email: 'server-error@example.com',
    role: 'employee',
  });
  assert.equal(serverError.status, 500);
  assert.deepEqual(await serverError.json(), { errorCode: 1 });
});

test('allows Manager user removal but denies Employee removal', async (t) => {
  const baseUrl = await startTestServer(t);
  const managerRemoval = await postAccountUser(baseUrl, 'remove', 'manager-access-token', {
    id: 'employee-1',
  });
  assert.equal(managerRemoval.status, 200);
  assert.deepEqual(await managerRemoval.json(), { removed: true });

  const employeeRemoval = await postAccountUser(baseUrl, 'remove', 'employee-access-token', {
    id: 'employee-1',
  });
  assert.equal(employeeRemoval.status, 403);

  const unauthenticated = await postAccountUser(baseUrl, 'add', undefined, {
    email: 'added@example.com',
    role: 'manager',
  });
  assert.equal(unauthenticated.status, 401);
});

test('lists account additional costs for every role and requires a session', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const accessToken of [
    'owner-access-token',
    'manager-access-token',
    'employee-access-token',
    'webadmin-access-token',
  ]) {
    const response = await fetch(`${baseUrl}/iamApi/account/additionalCosts`, {
      headers: { Cookie: `accessToken=${accessToken}` },
    });
    const costs = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(costs, []);
  }

  const unauthenticated = await fetch(`${baseUrl}/iamApi/account/additionalCosts`);
  assert.equal(unauthenticated.status, 401);
});

test('creates, updates, disables, and removes account additional costs', async (t) => {
  const baseUrl = await startTestServer(t);
  const created = await postAccountAdditionalCost(baseUrl, 'create', 'owner-access-token', {
    name: 'Service fee',
    kind: 'percentage',
    value: 5,
  });
  assert.equal(created.status, 200);
  assert.deepEqual(await created.json(), {
    id: 'account-cost-3',
    name: 'Service fee',
    kind: 'percentage',
    value: 5,
    enabled: true,
  });

  const updated = await postAccountAdditionalCost(baseUrl, 'update', 'owner-access-token', {
    id: 'account-cost-3',
    name: 'Service fee',
    kind: 'percentage',
    value: 5,
    enabled: false,
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).enabled, false);

  const removed = await postAccountAdditionalCost(baseUrl, 'remove', 'owner-access-token', {
    id: 'account-cost-3',
  });
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { removed: true });

  const employeeUpdate = await postAccountAdditionalCost(baseUrl, 'update', 'employee-access-token', {
    id: 'account-cost-4',
    name: 'Sample cost',
    kind: 'dollar',
    value: 25,
    enabled: false,
  });
  assert.equal(employeeUpdate.status, 200);
  const employeeRemoval = await postAccountAdditionalCost(baseUrl, 'remove', 'employee-access-token', {
    id: 'account-cost-4',
  });
  assert.equal(employeeRemoval.status, 403);
});

test('returns account additional-cost validation, server-error, and unauthenticated responses', async (t) => {
  const baseUrl = await startTestServer(t);
  const invalid = await postAccountAdditionalCost(baseUrl, 'create', 'owner-access-token', {
    name: 'Zero fee',
    kind: 'dollar',
    value: 0,
  });
  assert.equal(invalid.status, 400);

  const serverError = await postAccountAdditionalCost(baseUrl, 'create', 'owner-access-token', {
    name: 'Server error',
    kind: 'dollar',
    value: 99,
  });
  assert.equal(serverError.status, 500);

  const unauthenticated = await postAccountAdditionalCost(baseUrl, 'create', undefined, {
    name: 'Service fee',
    kind: 'percentage',
    value: 5,
  });
  assert.equal(unauthenticated.status, 401);
});

test('returns Step 4 client and folder structure scenarios', async (t) => {
  const baseUrl = await startTestServer(t);

  const clients = await getStep4Resource(baseUrl, 'clients', 'owner-access-token');
  assert.equal(clients.status, 200);
  assert.equal((await clients.json()).length, 2);

  const folders = await getStep4Resource(baseUrl, 'folders', 'owner-access-token');
  assert.equal(folders.status, 200);
  const ownerFolders = await folders.json();
  assert.equal(ownerFolders.length, 102);
  const ownerHarborFolders = ownerFolders.filter((folder) => folder.id.startsWith('harbor-folder-'));
  assert.equal(ownerHarborFolders.length, 100);
  assert.ok(ownerHarborFolders.every((folder) => folder.parentId === 'folder-1'));
  assert.equal(new Set(ownerFolders.map((folder) => folder.id)).size, ownerFolders.length);

  const proposals = await getStep4Resource(baseUrl, 'proposals', 'owner-access-token');
  assert.equal(proposals.status, 200);
  const ownerProposals = await proposals.json();
  assert.equal(ownerProposals.length, 102);
  assert.equal(ownerProposals.filter((proposal) => proposal.folderId === 'folder-1').length, 101);

  const managerClientsResponse = await getStep4Resource(baseUrl, 'clients', 'manager-access-token');
  assert.equal(managerClientsResponse.status, 200);
  const managerClients = await managerClientsResponse.json();
  assert.equal(managerClients.length, 100);
  assert.equal(managerClients[99].name, 'Manager Client 100');

  const managerFoldersResponse = await getStep4Resource(baseUrl, 'folders', 'manager-access-token');
  assert.equal(managerFoldersResponse.status, 200);
  const managerFolders = await managerFoldersResponse.json();
  assert.equal(managerFolders.length, 200);
  assert.deepEqual(managerFolders.filter((folder) => folder.id.startsWith('harbor-folder-')), ownerHarborFolders);
  assert.equal(new Set(managerFolders.map((folder) => folder.id)).size, managerFolders.length);
  const foldersById = new Map(managerFolders.map((folder) => [folder.id, folder]));
  assert.equal(foldersById.get('folder-2').parentId, 'folder-1');
  assert.equal(foldersById.get('folder-4').parentId, 'folder-3');
  assert.equal(managerFolders.filter((folder) => folder.parentId === null).length, 10);

  for (const resource of ['proposals']) {
    const managerResponse = await getStep4Resource(baseUrl, resource, 'manager-access-token');
    assert.equal(managerResponse.status, 200, `Manager can load ${resource}`);
    const managerProposals = await managerResponse.json();
    assert.deepEqual(managerProposals, ownerProposals);
    assert.equal(new Set(managerProposals.map((proposal) => proposal.id)).size, managerProposals.length);
  }

  const unauthenticated = await getStep4Resource(baseUrl, 'clients');
  assert.equal(unauthenticated.status, 401);
});

test('covers Step 4 client, folder, and proposal mutations', async (t) => {
  const baseUrl = await startTestServer(t);

  const created = await postStep4Resource(baseUrl, 'clients', 'create', 'owner-access-token', {
    name: 'Riverstone Builders',
  });
  assert.equal(created.status, 200);
  assert.equal((await created.json()).name, 'Riverstone Builders');

  const duplicate = await postStep4Resource(baseUrl, 'clients', 'create', 'owner-access-token', {
    name: 'Harbor Construction',
  });
  assert.equal(duplicate.status, 409);

  const movedFolder = await postStep4Resource(baseUrl, 'folders', 'move', 'owner-access-token', {
    id: 'folder-2',
    parentId: null,
  });
  assert.equal(movedFolder.status, 200);
  assert.equal((await movedFolder.json()).parentId, null);

  const assigned = await postStep4Resource(baseUrl, 'proposals', 'assign', 'owner-access-token', {
    id: 'proposal-2',
    clientId: 'client-1',
  });
  assert.equal(assigned.status, 200);
  assert.equal((await assigned.json()).clientId, 'client-1');

  const managerRemoval = await postStep4Resource(baseUrl, 'clients', 'remove', 'manager-access-token', {
    id: 'client-2',
  });
  assert.equal(managerRemoval.status, 200);
  assert.deepEqual(await managerRemoval.json(), { removed: true });

  const employeeRemoval = await postStep4Resource(baseUrl, 'clients', 'remove', 'employee-access-token', {
    id: 'client-1',
  });
  assert.equal(employeeRemoval.status, 403);
});

test('returns Step 5 proposal-authoring and Scope composition scenarios', async (t) => {
  const baseUrl = await startTestServer(t);

  const proposals = await getStep4Resource(baseUrl, 'proposals/authoring', 'owner-access-token');
  assert.equal(proposals.status, 200);
  const proposalList = await proposals.json();
  assert.equal(proposalList.length, 1);
  assert.equal(proposalList[0].date, '2026-12-16');
  const harbor = proposalList[0];
  assert.equal(harbor.details.length, 3);
  assert.equal(harbor.scopes.length, 5);
  assert.equal(harbor.scopes[0].details.length, 100);
  assert.equal(harbor.scopes[1].scopes.length, 100);
  assert.equal(harbor.scopes[2].details.length, 5);
  assert.equal(harbor.scopes[2].scopes.length, 5);
  for (const child of harbor.scopes[2].scopes) {
    assert.equal(child.details.length, 5);
    assert.equal(child.scopes.length, 5);
  }
  assert.ok(proposals.headers.get('x-conversation-id'));

  const empty = await getStep4Resource(baseUrl, 'proposals/authoring', 'empty-proposals-access-token');
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), []);

  const detail = await fetch(`${baseUrl}/iamApi/proposals/detail?id=proposal-1`, {
    headers: { Cookie: 'accessToken=owner-access-token' },
  });
  assert.equal(detail.status, 200);
  assert.deepEqual(await detail.json(), proposalList[0]);

  for (const token of ['manager-access-token', 'employee-access-token']) {
    const roleList = await getStep4Resource(baseUrl, 'proposals/authoring', token);
    assert.equal(roleList.status, 200);
    assert.deepEqual((await roleList.json())[0], proposalList[0]);
    const roleDetail = await fetch(`${baseUrl}/iamApi/proposals/detail?id=proposal-1`, {
      headers: { Cookie: `accessToken=${token}` },
    });
    assert.equal(roleDetail.status, 200);
    assert.deepEqual(await roleDetail.json(), proposalList[0]);
  }

  const scopes = await getStep4Resource(baseUrl, 'scopes', 'owner-access-token');
  assert.equal(scopes.status, 200);
  assert.equal((await scopes.json())[0].details[0].name, 'Shingles');

  const createdScope = await postStep4Resource(baseUrl, 'scopes', 'create', 'owner-access-token', {
    name: 'New Scope',
    notes: '',
    details: [],
  });
  assert.equal(createdScope.status, 201);
  assert.equal((await createdScope.json()).id, 'scope-new');

  const created = await postStep4Resource(baseUrl, 'proposals', 'create', 'owner-access-token', {
    title: 'New roof repair',
    date: '2026-12-17',
    clientId: 'client-1',
    folderId: 'folder-1',
  });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).folderId, 'folder-1');

  const proposalOnly = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: 'proposal-new',
    editScope: 'proposal',
    scopes: [
      { id: 'proposal-scope-2', sourceId: 'scope-2', name: 'Gutters', details: [] },
      { id: 'proposal-scope-1', sourceId: 'scope-1', name: 'Roofing', details: [] },
    ],
  });
  assert.equal(proposalOnly.status, 200);
  assert.equal((await proposalOnly.json()).scopes[0].sourceId, 'scope-2');

  const pricingError = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: 'proposal-pricing-error',
    editScope: 'proposal',
    details: [],
    scopes: [],
    additionalCosts: [],
  });
  assert.equal(pricingError.status, 500);
  assert.ok(pricingError.headers.get('x-conversation-id'));

  const shared = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: 'proposal-new',
    editScope: 'shared',
    scopes: [],
  });
  assert.equal(shared.status, 200);
  assert.equal((await shared.json()).scopes[0].notes, 'Shared note');
  assert.ok(shared.headers.get('x-conversation-id'));

  const conflict = await postStep4Resource(baseUrl, 'proposals', 'create', 'owner-access-token', {
    title: 'Duplicate proposal',
  });
  assert.equal(conflict.status, 409);

  const serverError = await postStep4Resource(baseUrl, 'proposals', 'create', 'owner-access-token', {
    title: 'Server error proposal',
  });
  assert.equal(serverError.status, 500);

  const forbidden = await postStep4Resource(baseUrl, 'proposals', 'update', 'employee-access-token', {
    id: 'other-proposal',
  });
  assert.equal(forbidden.status, 403);

  const unauthenticated = await getStep4Resource(baseUrl, 'proposals/authoring');
  assert.equal(unauthenticated.status, 401);
});

test('protects Scope management reads and persists authorized Scope and scopeDetail updates', async (t) => {
  const baseUrl = await startTestServer(t);
  const managementUrl = 'scopes/management';
  const original = await getStep4Resource(baseUrl, managementUrl, 'owner-access-token');
  assert.equal(original.status, 200);
  const originalScopes = await original.json();
  assert.equal(originalScopes.length, 100);
  assert.equal(new Set(originalScopes.map((item) => item.id)).size, 100);
  assert.equal(originalScopes[0].details[0].name, 'Shingles');
  assert.equal(originalScopes[0].details.length, 5);
  assert.equal(originalScopes[0].scopes.length, 5);
  for (const child of originalScopes[0].scopes) {
    assert.equal(child.scopes.length, 5);
    assert.equal(child.details.length, 5);
  }
  assert.ok(original.headers.get('x-conversation-id'));

  for (const token of ['manager-access-token', 'webadmin-access-token']) {
    const response = await getStep4Resource(baseUrl, managementUrl, token);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).length, 100);
    const update = await postStep4Resource(
      baseUrl,
      managementUrl,
      'update',
      token,
      { ...originalScopes[0], name: `Reviewed by ${token}` },
    );
    assert.equal(update.status, 200);
  }

  const employeeManagementRead = await getStep4Resource(baseUrl, managementUrl, 'employee-access-token');
  assert.equal(employeeManagementRead.status, 403);
  assert.ok(employeeManagementRead.headers.get('x-conversation-id'));
  const employeeProposalCatalogRead = await getStep4Resource(baseUrl, 'scopes', 'employee-access-token');
  assert.equal(employeeProposalCatalogRead.status, 200);
  assert.equal((await employeeProposalCatalogRead.json())[0].id, 'scope-1');

  const updatedScope = {
    ...originalScopes[0],
    name: 'Roofing and shingle replacement',
    details: originalScopes[0].details.map((detail) => detail.id === 'detail-1'
      ? { ...detail, notes: 'Use algae-resistant shingles.' }
      : detail),
    scopes: originalScopes[0].scopes.map((child, index) => index === 0
      ? { ...child, scopes: child.scopes.map((grandchild, childIndex) => childIndex === 0
        ? { ...grandchild, name: 'Protect all landscaping' }
        : grandchild) }
      : child),
  };
  const updated = await postStep4Resource(
    baseUrl,
    managementUrl,
    'update',
    'owner-access-token',
    updatedScope,
  );
  assert.equal(updated.status, 200);
  assert.deepEqual(await updated.json(), updatedScope);
  assert.ok(updated.headers.get('x-conversation-id'));

  const persistedManagement = await getStep4Resource(baseUrl, managementUrl, 'owner-access-token');
  assert.deepEqual((await persistedManagement.json())[0], updatedScope);
  const persistedProposalCatalog = await getStep4Resource(baseUrl, 'scopes', 'owner-access-token');
  assert.deepEqual((await persistedProposalCatalog.json())[0], updatedScope);

  const employeeUpdate = await postStep4Resource(
    baseUrl,
    managementUrl,
    'update',
    'employee-access-token',
    { ...updatedScope, name: 'Forbidden update' },
  );
  assert.equal(employeeUpdate.status, 403);
  assert.ok(employeeUpdate.headers.get('x-conversation-id'));

  const invalid = await postStep4Resource(baseUrl, managementUrl, 'update', 'owner-access-token', {
    ...updatedScope,
    name: '',
  });
  assert.equal(invalid.status, 400);
  const invalidNested = structuredClone(updatedScope);
  invalidNested.scopes[0].scopes[0].name = '  ';
  assert.equal((await postStep4Resource(baseUrl, managementUrl, 'update', 'owner-access-token', invalidNested)).status, 400);
  invalidNested.scopes[0].scopes[0].name = 'Valid name';
  invalidNested.scopes[0].details[0].name = '';
  assert.equal((await postStep4Resource(baseUrl, managementUrl, 'update', 'owner-access-token', invalidNested)).status, 400);
  const serverError = await postStep4Resource(baseUrl, managementUrl, 'update', 'owner-access-token', {
    ...updatedScope,
    id: 'scope-error',
  });
  assert.equal(serverError.status, 500);
  assert.ok(serverError.headers.get('x-conversation-id'));

  assert.equal((await getStep4Resource(baseUrl, managementUrl)).status, 401);
  assert.equal((await postStep4Resource(baseUrl, managementUrl, 'update', undefined, updatedScope)).status, 401);
});

test('opens listed and newly created proposals from folders', async (t) => {
  const baseUrl = await startTestServer(t);
  const read = (id, token) => fetch(`${baseUrl}/iamApi/proposals/detail?id=${id}`, {
    headers: { Cookie: `accessToken=${token}` },
  });
  const existing = await read('harbor-proposal-100', 'owner-access-token');
  assert.equal(existing.status, 200);
  assert.equal((await existing.json()).title, 'Harbor proposal 100');
  assert.equal((await read('missing', 'owner-access-token')).status, 404);
  const employeeList = await getStep4Resource(baseUrl, 'proposals', 'employee-access-token');
  assert.equal(employeeList.status, 200);
  assert.equal((await read('other-proposal', 'employee-access-token')).status, 403);

  const created = await postStep4Resource(baseUrl, 'proposals', 'create', 'owner-access-token', {
    title: 'Folder test', date: '2026-12-17', clientId: 'client-1', folderId: 'folder-1',
  });
  assert.equal(created.status, 201);
  const newProposal = await created.json();
  const list = await getStep4Resource(baseUrl, 'proposals', 'owner-access-token');
  assert.ok((await list.json()).some((item) => item.id === newProposal.id && item.title === 'Folder test'));
  assert.deepEqual(await (await read(newProposal.id, 'owner-access-token')).json(), newProposal);
  assert.equal((await read(newProposal.id, 'employee-access-token')).status, 403);
  assert.equal((await postStep4Resource(baseUrl, 'proposals', 'update', 'employee-access-token', {
    ...newProposal, title: 'Forbidden change',
  })).status, 403);
  const second = await postStep4Resource(baseUrl, 'proposals', 'create', 'owner-access-token', {
    title: 'Second folder test', date: '2026-12-18', clientId: 'client-1', folderId: 'folder-1',
  });
  const secondProposal = await second.json();
  assert.notEqual(secondProposal.id, newProposal.id);
  assert.deepEqual(await (await read(secondProposal.id, 'owner-access-token')).json(), secondProposal);
  const updated = await postStep4Resource(baseUrl, 'proposals', 'update', 'owner-access-token', {
    ...newProposal, title: 'Updated folder test',
  });
  assert.equal(updated.status, 200);
  assert.equal((await (await read(newProposal.id, 'owner-access-token')).json()).title, 'Updated folder test');
  const removed = await postStep4Resource(baseUrl, 'proposals', 'remove', 'owner-access-token', { id: newProposal.id });
  assert.equal(removed.status, 200);
  assert.equal((await read(newProposal.id, 'owner-access-token')).status, 404);
  const after = await getStep4Resource(baseUrl, 'proposals', 'owner-access-token');
  assert.ok(!(await after.json()).some((item) => item.id === newProposal.id));
});

test('persists Harbor proposal details and nested Scopes across reads', async (t) => {
  const baseUrl = await startTestServer(t);
  const read = () => fetch(`${baseUrl}/iamApi/proposals/detail?id=proposal-1`, {
    headers: { Cookie: 'accessToken=owner-access-token' },
  });
  const original = await (await read()).json();
  original.details[0].notes = 'Updated proposal note';
  original.details[0].quantity = 2;
  original.details[0].unitPrice = 125.5;
  original.scopes[2].scopes[0].details[0].name = 'Updated nested detail';
  original.scopes[2].scopes[0].details[0].quantity = 3;
  original.scopes[2].scopes[0].details[0].unitPrice = 0.1;
  original.additionalCosts = [
    { id: 'proposal-fee-1', name: 'Handling', kind: 'dollar', value: 12.5 },
    { id: 'proposal-fee-2', name: 'Service', kind: 'percentage', value: 2.5 },
  ];
  const saved = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: original.id,
    editScope: 'proposal',
    details: original.details,
    scopes: original.scopes,
    additionalCosts: original.additionalCosts,
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), original);
  assert.ok(saved.headers.get('x-conversation-id'));
  assert.deepEqual(await (await read()).json(), original);
  const list = await getStep4Resource(baseUrl, 'proposals/authoring', 'manager-access-token');
  assert.deepEqual((await list.json())[0], original);

  const updated = await postStep4Resource(baseUrl, 'proposals', 'update', 'owner-access-token', {
    ...original, title: 'Updated Harbor proposal',
  });
  assert.equal(updated.status, 200);
  assert.equal((await updated.json()).scopes[2].scopes[0].details[0].name, 'Updated nested detail');
  assert.equal((await (await read()).json()).title, 'Updated Harbor proposal');

  const invalid = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: original.id,
    editScope: 'proposal',
    details: [],
    scopes: [],
    additionalCosts: { invalid: true },
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual((await (await read()).json()).additionalCosts, original.additionalCosts);
  assert.ok(invalid.headers.get('x-conversation-id'));

  const shared = await postStep4Resource(baseUrl, 'proposals', 'composition', 'owner-access-token', {
    proposalId: original.id, editScope: 'shared', details: [], scopes: [],
  });
  assert.equal(shared.status, 400);
  const denied = await postStep4Resource(baseUrl, 'proposals', 'composition', undefined, {
    proposalId: original.id, editScope: 'proposal', details: [], scopes: [],
  });
  assert.equal(denied.status, 401);
});

test('returns the configured forbidden response for the Playwright access-denied scenario', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'forbidden@a.com', 'any-password');

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { errorCode: 0 });
});

test('returns the configured server error for the Playwright server-error scenario', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'serverError@a.com', 'any-password');

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { errorCode: 1 });
});

test('preserves existing username-only login scenarios', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'success@a.com', 'any-password');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: 'abc' });
});

test('returns 404 when no login scenario matches', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'unknown@a.com', 'any-password');

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'No matching scenario' });
});

test('passes configured response headers through for success and error scenarios', async (t) => {
  const mockData = {
    'test/response-contract': {
      requestMethod: 'GET',
      dataType: 'json',
      scenarios: [
        {
          description: 'successful response',
          trigger: { paramName: 'case', paramValue: 'success' },
          response: {
            status: 200,
            responseData: { result: 'ok' },
            headers: { 'X-Conversation-ID': 'success-conversation' },
          },
        },
        {
          description: 'error response',
          trigger: { paramName: 'case', paramValue: 'failure' },
          response: {
            status: 500,
            responseData: { errorCode: 1 },
            headers: { 'X-Conversation-ID': 'failure-conversation' },
          },
        },
      ],
    },
  };
  const baseUrl = await startTestServer(t, undefined, mockData);

  const success = await fetch(`${baseUrl}/test/response-contract?case=success`);
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { result: 'ok' });
  assert.equal(success.headers.get('x-conversation-id'), 'success-conversation');

  const failure = await fetch(`${baseUrl}/test/response-contract?case=failure`);
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), { errorCode: 1 });
  assert.equal(failure.headers.get('x-conversation-id'), 'failure-conversation');
});

test('parses multipart form data and matches every configured request parameter', async (t) => {
  const mockData = {
    'test/template-upload': {
      requestMethod: 'POST',
      dataType: 'formdata',
      scenarios: [
        {
          description: 'template upload request',
          trigger: { params: { username: 'template-editor', action: 'upload' } },
          response: { status: 201, responseData: { uploaded: true } },
        },
      ],
    },
  };
  const baseUrl = await startTestServer(t, undefined, mockData);
  const formData = new FormData();
  formData.set('username', 'template-editor');
  formData.set('action', 'upload');

  const response = await fetch(`${baseUrl}/test/template-upload`, {
    method: 'POST',
    body: formData,
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { uploaded: true });
});

test('continues to parse JSON registration requests', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRegistration(baseUrl, {
    username: 'success@a.com',
    phoneNumber: '2125550100',
    password: 'any-password',
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: 'abc' });
});

test('simulates registration credentials being accepted by a later login', async (t) => {
  const baseUrl = await startTestServer(t);
  const credentials = {
    username: 'welcome@a.com',
    phoneNumber: '2125550140',
    password: 'Playwright123!',
  };
  const registration = await postRegistration(baseUrl, credentials);
  const login = await postLogin(baseUrl, credentials.username, credentials.password);

  assert.equal(registration.status, 200);
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { refreshToken: 'welcome-session-token' });
});

test('returns the duplicate-account response for an already registered email', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRegistration(baseUrl, {
    username: 'fail5@a.com',
    phoneNumber: '2125550100',
    password: 'Playwright123!',
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { errorCode: 5 });
});

test('does not match successful registration when the phone number is missing', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRegistration(baseUrl, {
    username: 'success@a.com',
    password: 'any-password',
  });

  assert.equal(response.status, 404);
});

test('returns the duplicate-account response for an already registered phone number', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRegistration(baseUrl, {
    username: 'duplicatePhone@a.com',
    phoneNumber: '2125550130',
    password: 'Playwright123!',
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { errorCode: 5 });
});

test('returns the password-requirements response for a common password', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postRegistration(baseUrl, {
    username: 'commonPassword@a.com',
    phoneNumber: '2125550131',
    password: 'Password123!',
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { errorCode: 2 });
});

test('redacts passwords from login and registration request logs', async (t) => {
  const logs = [];
  const baseUrl = await startTestServer(t, { log: (message) => logs.push(message) });
  const loginPassword = 'Playwright123!';
  const registrationPassword = 'RegistrationSecret123!';
  await postLogin(baseUrl, 'playwright@a.com', loginPassword);
  await postRegistration(baseUrl, {
    username: 'success@a.com',
    phoneNumber: '2125550100',
    password: registrationPassword,
  });

  const requestLog = logs.join('\n');
  assert.equal(requestLog.includes(loginPassword), false);
  assert.equal(requestLog.includes(registrationPassword), false);
  assert.equal(requestLog.includes('[REDACTED]'), true);
});
