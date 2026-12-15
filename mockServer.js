const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('node:crypto');
const bodyParser = require('body-parser');
const cors = require('cors');
const multer = require('multer');

function loadMockData() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'mockServerData.json'), 'utf-8'));
}

function getCookieValue(cookieHeader, name) {
  const cookie = (cookieHeader || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));

  return cookie?.slice(name.length + 1);
}

function createApp(mockData = loadMockData(), logger = console) {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader('X-Conversation-ID', randomUUID());
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cors({
    origin: ['http://127.0.0.1:4200', 'http://localhost:4200'],
    credentials: true,
    exposedHeaders: ['X-Conversation-ID'],
  }));
  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));

  const upload = multer();

  Object.entries(mockData).forEach(([endpoint, config]) => {
    const method = config.requestMethod.toLowerCase();
    const handler = method === 'post' && config.dataType.toLowerCase() === 'formdata'
      ? [upload.none(), requestHandler]
      : requestHandler;

    app[method](`/${endpoint}`, handler);
    logger.log(`✔ Mocked ${method.toUpperCase()} /${endpoint}`);
  });

  function requestHandler(req, res) {
    const endpoint = req.path.substring(1);
    const config = mockData[endpoint];
    const method = config.requestMethod.toLowerCase();

    let requestData = {};
    if (method === 'post') {
      requestData = req.body;
    } else if (method === 'get') {
      requestData = req.query;
    }

    logger.log(`➡ API called: [${method.toUpperCase()}] /${endpoint}`);
    const loggedRequestData = { ...requestData };
    if ('password' in loggedRequestData) {
      loggedRequestData.password = '[REDACTED]';
    }
    logger.log(`📥 requestData = ${JSON.stringify(loggedRequestData, null, 2)}`);

    const scenario = config.scenarios.find((candidate) => {
      const trigger = candidate.trigger || {};
      const paramsMatch = trigger.params
        ? Object.entries(trigger.params).every(
          ([paramName, paramValue]) => requestData[paramName] === paramValue
        )
        : trigger.paramName
          ? requestData[trigger.paramName] === trigger.paramValue
          : true;
      const cookiesMatch = trigger.cookies
        ? Object.entries(trigger.cookies).every(
          ([name, value]) => getCookieValue(req.headers.cookie, name) === value
        )
        : true;

      return paramsMatch && cookiesMatch;
    });

    if (scenario) {
      const trigger = scenario.trigger || {};
      const matchedParams = trigger.params
        ? Object.keys(trigger.params).join(', ')
        : trigger.paramName
          ? `${trigger.paramName}=${trigger.paramValue}`
          : trigger.cookies
            ? `cookies=${Object.keys(trigger.cookies).join(', ')}`
            : scenario.description;
      logger.log(`✅ Scenario matched: ${matchedParams}`);
      if (scenario.response.headers) {
        res.set(scenario.response.headers);
      }
      if (scenario.response.accessToken) {
        const { name, value, clear, ...configuredOptions } = scenario.response.accessToken;
        const insecureE2eCookie = req.get('x-e2e-insecure-cookie') === 'true';
        const cookieOptions = {
          httpOnly: true,
          secure: !insecureE2eCookie,
          sameSite: insecureE2eCookie ? 'lax' : 'none',
          path: '/',
          ...configuredOptions,
        };

        if (clear) {
          res.clearCookie(name, cookieOptions);
        } else {
          res.cookie(name, value, cookieOptions);
        }
      }
      res.status(scenario.response.status).json(scenario.response.responseData);
    } else {
      logger.log('❌ No matching scenario');
      res.status(404).json({ error: 'No matching scenario' });
    }
  }

  return app;
}

function startServer(port = 3000) {
  const app = createApp();
  return app.listen(port, () => {
    console.log(`🚀 Mock API Server running at http://localhost:${port}`);
  });
}

if (require.main === module) {
  startServer();
}

module.exports = { createApp, startServer };
