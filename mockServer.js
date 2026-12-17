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

function validManagedScope(scope) {
  return scope !== null && typeof scope === 'object'
    && typeof scope.name === 'string' && !!scope.name.trim()
    && Array.isArray(scope.details)
    && scope.details.every((detail) => detail !== null && typeof detail === 'object'
      && typeof detail.name === 'string' && !!detail.name.trim())
    && (scope.scopes === undefined
      || (Array.isArray(scope.scopes) && scope.scopes.every(validManagedScope)));
}

function createApp(mockData = loadMockData(), logger = console) {
  const app = express();
  const proposalState = new Map();
  const scopeCatalog = new Map();
  const rootDetailCatalog = new Map();
  const createdProposals = new Set();
  const removedProposals = new Set();
  for (const config of Object.values(mockData)) {
    for (const scenario of config.scenarios) {
      const state = scenario.response.state;
      if (state?.operation !== 'read' || proposalState.has(state.key)) continue;
      const data = scenario.response.responseData;
      const proposal = Array.isArray(data) ? data.find((item) => item.id === state.key) : data;
      if (!proposal || proposal.id !== state.key) {
        throw new Error(`Missing initial proposal state for ${state.key}`);
      }
      proposalState.set(state.key, structuredClone(proposal));
    }
  }
  const scopeCatalogScenario = mockData['iamApi/scopes/management']?.scenarios.find(
    (scenario) => scenario.response.status === 200 && Array.isArray(scenario.response.responseData)
  );
  for (const scope of scopeCatalogScenario?.response.responseData ?? []) {
    scopeCatalog.set(scope.id, structuredClone(scope));
  }
  const rootDetailScenario = mockData['iamApi/details/management']?.scenarios.find(
    (scenario) => scenario.response.status === 200 && Array.isArray(scenario.response.responseData)
  );
  for (const detail of rootDetailScenario?.response.responseData ?? []) {
    rootDetailCatalog.set(detail.id, structuredClone(detail));
  }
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
      const state = scenario.response.state;
      if (state) {
        if (state.operation === 'rootDetailList') {
          return res.status(scenario.response.status).json(
            [...rootDetailCatalog.values()].map((detail) => structuredClone(detail))
          );
        }
        if (state.operation === 'rootDetailUpdate') {
          const detail = rootDetailCatalog.get(requestData.id);
          if (!detail) return res.status(404).json({ errorCode: 2 });
          if (typeof requestData.name !== 'string' || !requestData.name.trim() ||
              typeof requestData.notes !== 'string') {
            return res.status(400).json({ errorCode: 2 });
          }
          const updated = { ...detail, name: requestData.name, notes: requestData.notes };
          rootDetailCatalog.set(detail.id, updated);
          return res.status(scenario.response.status).json(structuredClone(updated));
        }
        if (state.operation === 'scopeList') {
          return res.status(scenario.response.status).json(
            [...scopeCatalog.values()].map((scope) => structuredClone(scope))
          );
        }
        if (state.operation === 'scopeUpdate') {
          const scope = scopeCatalog.get(requestData.id);
          if (!scope) return res.status(404).json({ errorCode: 2 });
          if (!validManagedScope(requestData)) {
            return res.status(400).json({ errorCode: 2 });
          }
          const updatedScope = {
            ...scope,
            ...structuredClone(requestData),
            details: structuredClone(requestData.details),
          };
          scopeCatalog.set(updatedScope.id, updatedScope);
          return res.status(scenario.response.status).json(structuredClone(updatedScope));
        }
        if (state.operation === 'summaryList') {
          const summaries = scenario.response.responseData;
          const ids = new Set(summaries.map((item) => item.id));
          const created = [...createdProposals]
            .filter((id) => !ids.has(id))
            .map((id) => proposalState.get(id));
          const result = [...created, ...summaries]
            .filter((item) => item && !removedProposals.has(item.id))
            .map((item) => {
              const proposal = proposalState.get(item.id);
              return proposal
                ? { id: proposal.id, title: proposal.title, folderId: proposal.folderId, clientId: proposal.clientId, ownerId: proposal.ownerId }
                : item;
            });
          return res.status(scenario.response.status).json(result);
        }
        if (state.operation === 'create') {
          if (!requestData.title || !requestData.date || !requestData.clientId || !requestData.folderId) {
            return res.status(400).json({ errorCode: 2 });
          }
          const baseId = scenario.response.responseData.id;
          let id = baseId;
          for (let suffix = 2; createdProposals.has(id); suffix++) id = `${baseId}-${suffix}`;
          const proposal = { ...scenario.response.responseData, id,
            title: requestData.title, date: requestData.date,
            clientId: requestData.clientId, folderId: requestData.folderId };
          proposalState.set(proposal.id, proposal);
          createdProposals.add(proposal.id);
          removedProposals.delete(proposal.id);
          return res.status(scenario.response.status).json(proposal);
        }
        let summaryProposal;
        if (['summaryRead', 'summaryMetadata', 'summaryComposition', 'summaryRemove'].includes(state.operation)) {
          const token = getCookieValue(req.headers.cookie, 'accessToken');
          const summaryScenario = mockData['iamApi/proposals'].scenarios.find(
            (item) => item.trigger?.cookies?.accessToken === token
          );
          const id = state.operation === 'summaryComposition' ? requestData.proposalId : requestData.id;
          const summary = summaryScenario?.response.responseData.find((item) => item.id === id) ??
            (createdProposals.has(id) ? proposalState.get(id) : undefined);
          if (!summary || removedProposals.has(id)) {
            return res.status(404).json({ errorCode: 2 });
          }
          if (token === 'employee-access-token' && summary.ownerId !== 'employee-1') {
            return res.status(403).json({ errorCode: 2 });
          }
          summaryProposal = proposalState.get(summary.id);
          if (!summaryProposal) {
            summaryProposal = { ...summary, date: state.date, details: [], scopes: [] };
            proposalState.set(summary.id, summaryProposal);
          }
          if (state.operation === 'summaryRead') {
            return res.status(scenario.response.status).json(summaryProposal);
          }
          if (state.operation === 'summaryRemove') {
            proposalState.delete(summary.id);
            createdProposals.delete(summary.id);
            removedProposals.add(summary.id);
            return res.status(scenario.response.status).json({ removed: true });
          }
          if (state.operation === 'summaryComposition' && requestData.editScope !== 'proposal') {
            return res.status(400).json({ errorCode: 2, message: 'Choose This proposal only for this mock proposal.' });
          }
        }
        if (state.operation === 'remove') {
          if (!proposalState.has(state.key)) return res.status(404).json({ errorCode: 2 });
          proposalState.delete(state.key);
          createdProposals.delete(state.key);
          removedProposals.add(state.key);
          return res.status(scenario.response.status).json({ removed: true });
        }
        const proposal = summaryProposal ?? proposalState.get(state.key);
        if (!proposal) return res.status(404).json({ errorCode: 2 });
        if (getCookieValue(req.headers.cookie, 'accessToken') === 'employee-access-token' && proposal.ownerId !== 'employee-1') {
          return res.status(403).json({ errorCode: 2 });
        }
        if (state.operation === 'read') {
          const data = scenario.response.responseData;
          const result = Array.isArray(data)
            ? data.map((item) => item.id === state.key ? proposal : item)
            : proposal;
          return res.status(scenario.response.status).json(result);
        }
        if (state.operation === 'composition' || state.operation === 'summaryComposition') {
          if ((requestData.details !== undefined && !Array.isArray(requestData.details)) ||
              (requestData.additionalCosts !== undefined && !Array.isArray(requestData.additionalCosts)) ||
              !Array.isArray(requestData.scopes)) {
            return res.status(400).json({ errorCode: 2 });
          }
          proposal.details = structuredClone(requestData.details ?? []);
          proposal.scopes = structuredClone(requestData.scopes);
          if (requestData.additionalCosts !== undefined) {
            proposal.additionalCosts = structuredClone(requestData.additionalCosts);
          }
        } else if (state.operation === 'metadata' || state.operation === 'summaryMetadata') {
          if (!requestData.title || !requestData.date || !requestData.clientId || !requestData.folderId) {
            return res.status(400).json({ errorCode: 2 });
          }
          for (const key of ['title', 'date', 'clientId', 'folderId']) proposal[key] = requestData[key];
        } else {
          throw new Error(`Unknown proposal state operation: ${state.operation}`);
        }
        return res.status(scenario.response.status).json(proposal);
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
