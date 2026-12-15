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
});

test('rejects an incorrect password for the Playwright account', async (t) => {
  const baseUrl = await startTestServer(t);
  const response = await postLogin(baseUrl, 'playwright@a.com', 'WrongPassword123!');

  assert.equal(response.status, 401);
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
  const response = await fetch(`${baseUrl}/iamApi/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'success@a.com', password: 'any-password' }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { refreshToken: 'abc' });
});

test('redacts passwords from request logs', async (t) => {
  const logs = [];
  const baseUrl = await startTestServer(t, { log: (message) => logs.push(message) });
  const password = 'Playwright123!';
  await postLogin(baseUrl, 'playwright@a.com', password);

  const requestLog = logs.join('\n');
  assert.equal(requestLog.includes(password), false);
  assert.equal(requestLog.includes('[REDACTED]'), true);
});
