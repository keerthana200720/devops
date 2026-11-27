const express = require('express');
const cors = require('cors');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { createDatabase } = require('./db');
const { PipelineService, ENVIRONMENTS } = require('./services/pipeline');
const { DeploymentService } = require('./services/deployments');

async function createApp(options = {}) {
  const db = options.db || await createDatabase(options.dbPath);
  const rootDir = options.rootDir || path.resolve(__dirname, '..', '..');
  const events = new EventEmitter();
  const startedAt = Date.now();
  const app = express();
  app.use(cors({
    origin: process.env.AUTODEPLOY_ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173'],
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type']
  }));
  app.use(express.json({ limit: '16kb' }));

  const pipeline = new PipelineService({
    db,
    rootDir,
    commandRunner: options.commandRunner,
    healthCheck: options.healthCheck,
    log: (event) => events.emit('log', event)
  });
  const deployments = new DeploymentService({ db, rootDir, commandRunner: options.commandRunner });
  const getHealth = () => {
    const lastSuccess = db.prepare("SELECT version, environment, created_at AS createdAt FROM deployments WHERE status = 'success' ORDER BY id DESC LIMIT 1").get() || null;
    return {
      status: 'healthy',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      deploymentVersion: lastSuccess?.version || process.env.DEPLOYMENT_VERSION || 'local',
      lastSuccessfulDeployment: lastSuccess,
      timestamp: new Date().toISOString()
    };
  };

  app.get('/api/health', (_req, res) => res.json(getHealth()));

  app.post('/api/pipelines', async (req, res, next) => {
    try {
      const target = req.body?.target || 'development';
      if (!ENVIRONMENTS.includes(target)) return res.status(400).json({ error: 'target must be development, staging, or production.' });
      const result = await pipeline.start({ target });
      return res.status(202).json(result);
    } catch (error) {
      return next(error);
    }
  });
  app.post('/api/pipelines/fail', async (req, res, next) => {
    try {
      const target = req.body?.target || 'development';
      if (!ENVIRONMENTS.includes(target)) return res.status(400).json({ error: 'target must be development, staging, or production.' });
      return res.status(202).json(await pipeline.start({ target, simulateFailure: true }));
    } catch (error) {
      return next(error);
    }
  });
  app.post('/api/pipelines/retry', async (_req, res, next) => {
    try {
      const latest = pipeline.latest;
      if (!latest || latest.status !== 'failed') return res.status(409).json({ error: 'There is no failed pipeline to retry.' });
      return res.status(202).json(await pipeline.start({ target: latest.target }));
    } catch (error) {
      return next(error);
    }
  });
  app.get('/api/pipelines', (_req, res) => {
    const current = pipeline.latest;
    res.json(current ? pipeline.get(current.id) : null);
  });
  app.get('/api/pipelines/history', (_req, res) => {
    const rows = db.prepare('SELECT id FROM pipelines ORDER BY rowid DESC LIMIT 50').all();
    return res.json(rows.map(({ id }) => pipeline.get(id)));
  });
  app.get('/api/pipelines/:id', (req, res) => {
    const result = pipeline.get(req.params.id);
    if (!result) return res.status(404).json({ error: 'Pipeline not found.' });
    return res.json(result);
  });
  app.get('/api/pipelines/:id/logs', (req, res) => {
    if (!pipeline.get(req.params.id)) return res.status(404).json({ error: 'Pipeline not found.' });
    return res.json(pipeline.getLogs(req.params.id));
  });
  app.get('/api/deployments', (_req, res) => res.json(deployments.list()));
  app.post('/api/deployments', async (req, res, next) => {
    try {
      const { environment } = req.body || {};
      if (!ENVIRONMENTS.includes(environment)) return res.status(400).json({ error: 'environment must be development, staging, or production.' });
      return res.json(await deployments.deploy(environment));
    } catch (error) {
      return next(error);
    }
  });
  app.post('/api/rollback', async (req, res, next) => {
    try {
      const { environment } = req.body || {};
      if (!ENVIRONMENTS.includes(environment)) return res.status(400).json({ error: 'environment must be development, staging, or production.' });
      return res.json(await deployments.rollback(environment));
    } catch (error) {
      return next(error);
    }
  });
  app.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    });
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
    const listener = (event) => res.write(`data: ${JSON.stringify({ type: 'log', ...event })}\n\n`);
    events.on('log', listener);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 20000);
    req.on('close', () => {
      clearInterval(heartbeat);
      events.off('log', listener);
    });
  });
  app.post('/api/commands', async (req, res, next) => {
    try {
      const raw = req.body?.command;
      if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > 120) {
        return res.status(400).json({ error: 'Enter a command between 1 and 120 characters.' });
      }
      const command = raw.trim().toLowerCase().replace(/\s+/g, ' ');
      const deployMatch = command.match(/^deploy (development|staging|production)$/);
      if (command === 'help') return res.json({ output: 'Commands: pipeline run | pipeline status | pipeline logs | pipeline fail | pipeline retry | deploy development|staging|production | deployment history | rollback | health | clear' });
      if (command === 'clear') return res.json({ output: 'Terminal cleared.', action: 'clear' });
      if (command === 'health') {
        const health = getHealth();
        return res.json({
          output: `API ${health.status}; uptime ${health.uptimeSeconds}s; deployment ${health.deploymentVersion}.`,
          data: health
        });
      }
      if (command === 'pipeline run' || command === 'pipeline fail') {
        const target = req.body?.target || 'development';
        if (!ENVIRONMENTS.includes(target)) return res.status(400).json({ error: 'target must be development, staging, or production.' });
        const started = await pipeline.start({ target, simulateFailure: command === 'pipeline fail' });
        return res.status(202).json({ output: `Started ${command === 'pipeline fail' ? 'controlled failure demo' : 'pipeline'} ${started.id}.`, data: started });
      }
      if (command === 'pipeline retry') {
        const latest = pipeline.latest;
        if (!latest || latest.status !== 'failed') return res.status(409).json({ error: 'There is no failed pipeline to retry.' });
        const result = await pipeline.start({ target: latest.target });
        return res.status(202).json({ output: `Retry started as pipeline ${result.id}.`, data: result });
      }
      if (command === 'pipeline status') {
        const latest = pipeline.latest;
        return res.json({ output: latest ? `Pipeline ${latest.id}: ${latest.status}${latest.current_stage ? ` — ${latest.current_stage}` : ''}.` : 'No pipeline has run yet.', data: latest ? pipeline.get(latest.id) : null });
      }
      if (command === 'pipeline logs') {
        const latest = pipeline.latest;
        return res.json({ output: latest ? `Returning ${pipeline.getLogs(latest.id).length} log entries.` : 'No pipeline logs yet.', data: latest ? pipeline.getLogs(latest.id) : [] });
      }
      if (command === 'deployment history') return res.json({ output: `Returning ${deployments.list().length} deployment records.`, data: deployments.list() });
      if (command === 'rollback') return res.status(400).json({ error: 'Specify the environment: rollback development, rollback staging, or rollback production.' });
      const rollbackMatch = command.match(/^rollback (development|staging|production)$/);
      if (rollbackMatch) {
        const result = await deployments.rollback(rollbackMatch[1]);
        return res.json({ output: `Rolled ${result.environment} back to ${result.version}.`, data: result });
      }
      if (deployMatch) {
        const result = await deployments.deploy(deployMatch[1]);
        return res.json({ output: `Deployed ${result.version} to ${result.environment}.`, data: result });
      }
      return res.status(400).json({ error: `Unknown command "${raw.trim()}". Type help to see available commands.` });
    } catch (error) {
      return next(error);
    }
  });

  app.use((error, _req, res, _next) => {
    const conflict = /already running/.test(error.message);
    res.status(conflict ? 409 : 500).json({ error: error.message || 'Internal server error.' });
  });
  app.locals.db = db;
  app.locals.pipeline = pipeline;
  return app;
}

module.exports = { createApp };
