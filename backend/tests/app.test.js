const request = require('supertest');
const { createApp } = require('../src/app');

describe('AutoDeploy API', () => {
  let app;
  let db;
  let runner;

  beforeEach(async () => {
    runner = jest.fn((command, args, options) => {
      if (options?.env?.AUTODEPLOY_SIMULATE_TEST_FAILURE === '1' && args?.includes('test:ci')) {
        return Promise.reject(new Error('Intentional failure requested by the pipeline fail demonstration command.'));
      }
      return Promise.resolve('1 passed, 0 failed');
    });
    app = await createApp({
      dbPath: ':memory:',
      rootDir: process.cwd(),
      commandRunner: runner,
      healthCheck: async () => {}
    });
    db = app.locals.db;
  });

  afterEach(() => db.close());

  test('health endpoint returns status and deployment metadata', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('healthy');
    expect(response.body).toHaveProperty('uptimeSeconds');
    expect(response.body).toHaveProperty('lastSuccessfulDeployment');
  });

  test('health command returns the live health endpoint details', async () => {
    const response = await request(app).post('/api/commands').send({ command: 'health' });
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('healthy');
    expect(response.body.data).toHaveProperty('deploymentVersion');
    expect(response.body.data).toHaveProperty('lastSuccessfulDeployment');
    expect(response.body.output).toMatch(/uptime \d+s/);
  });

  test('pipeline run command uses and validates the selected environment', async () => {
    const started = await request(app).post('/api/commands').send({ command: 'pipeline run', target: 'staging' });
    expect(started.status).toBe(202);
    expect(started.body.data.target).toBe('staging');
    await waitForStatus(app.locals.pipeline, started.body.data.id, 'success');

    const invalid = await request(app).post('/api/commands').send({ command: 'pipeline run', target: 'mars' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error).toMatch(/target must be/);
  });

  test('pipeline endpoint starts a persisted pipeline', async () => {
    const response = await request(app).post('/api/pipelines').send({ target: 'staging' });
    expect(response.status).toBe(202);
    expect(response.body.status).toBe('running');
    expect(response.body.target).toBe('staging');
    await waitForStatus(app.locals.pipeline, response.body.id, 'success');
    const completed = app.locals.pipeline.get(response.body.id);
    expect(completed.stages.every((stage) => stage.status === 'success')).toBe(true);
    expect(runner).toHaveBeenCalledWith(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--include=dev'],
      expect.objectContaining({ cwd: process.cwd() })
    );
    expect((await request(app).get(`/api/pipelines/${response.body.id}`)).status).toBe(200);
    const logs = await request(app).get(`/api/pipelines/${response.body.id}/logs`);
    expect(logs.status).toBe(200);
    expect(logs.body.some((entry) => entry.stage === 'Pipeline')).toBe(true);
    expect((await request(app).get('/api/deployments')).body[0].status).toBe('success');
    expect((await request(app).get('/api/health')).body.deploymentVersion).toBe(completed.version);
  });

  test('Docker CLI absence provides host-runner guidance', async () => {
    const missingDocker = new Error('spawn docker ENOENT');
    missingDocker.code = 'ENOENT';
    runner.mockImplementation((command) => (
      command === 'docker' ? Promise.reject(missingDocker) : Promise.resolve('1 passed, 0 failed')
    ));

    const response = await request(app).post('/api/pipelines').send({ target: 'development' });
    await waitForStatus(app.locals.pipeline, response.body.id, 'failed');
    const failed = app.locals.pipeline.get(response.body.id);

    expect(failed.stages.find((stage) => stage.name === 'Docker Image Creation').error).toMatch(/host dashboard/);
    expect(failed.stages.find((stage) => stage.name === 'Deployment').status).toBe('skipped');
  });

  test('rejects invalid deployment environments', async () => {
    const response = await request(app).post('/api/pipelines').send({ target: 'mars' });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/target must be/);
  });

  test('controlled failure command reports a meaningful test failure', async () => {
    const response = await request(app).post('/api/commands').send({ command: 'pipeline fail' });
    expect(response.status).toBe(202);
    await waitForStatus(app.locals.pipeline, response.body.data.id, 'failed');
    const result = app.locals.pipeline.get(response.body.data.id);
    expect(result.status).toBe('failed');
    expect(result.failed_tests).toBe(1);
    expect(result.stages.find((stage) => stage.name === 'Automated Testing').status).toBe('failed');
    expect(result.stages.find((stage) => stage.name === 'Build').status).toBe('skipped');
    expect(app.locals.pipeline.getLogs(result.id).some((entry) => entry.message.includes('Controlled demo failure'))).toBe(true);
  });

  test('retry reruns a failed pipeline without the failure injection', async () => {
    const failed = await request(app).post('/api/pipelines/fail').send({ target: 'development' });
    await waitForStatus(app.locals.pipeline, failed.body.id, 'failed');
    const retried = await request(app).post('/api/pipelines/retry').send({});
    expect(retried.status).toBe(202);
    await waitForStatus(app.locals.pipeline, retried.body.id, 'success');
    expect(runner).toHaveBeenCalledWith(
      'npm',
      ['run', 'test:ci'],
      expect.objectContaining({ env: expect.not.objectContaining({ AUTODEPLOY_SIMULATE_TEST_FAILURE: '1' }) })
    );
  });

  async function waitForStatus(service, id, expected) {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (service.get(id)?.status === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Pipeline did not reach status ${expected}.`);
  }

  test('unknown commands and malformed commands return useful client errors', async () => {
    const unknown = await request(app).post('/api/commands').send({ command: 'rm -rf /' });
    const empty = await request(app).post('/api/commands').send({ command: ' ' });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toMatch(/Unknown command/);
    expect(empty.status).toBe(400);
  });

  test('pipeline status and logs endpoints return 404 for missing pipeline IDs', async () => {
    expect((await request(app).get('/api/pipelines/missing')).status).toBe(404);
    expect((await request(app).get('/api/pipelines/missing/logs')).status).toBe(404);
  });

  test('deployment history is empty until a deployment is recorded', async () => {
    const response = await request(app).get('/api/deployments');
    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
  });

  test('rollback refuses when there is no previous successful version', async () => {
    const response = await request(app).post('/api/rollback').send({ environment: 'development' });
    expect(response.status).toBe(500);
    expect(response.body.error).toMatch(/No previous successful/);
  });

  test('rollback restores the prior successful version and records it', async () => {
    db.prepare('INSERT INTO deployments (version, environment, status, created_at) VALUES (?, ?, ?, ?)').run('v1', 'staging', 'success', '2026-01-01T00:00:00.000Z');
    db.prepare('INSERT INTO deployments (version, environment, status, created_at) VALUES (?, ?, ?, ?)').run('v2', 'staging', 'success', '2026-01-02T00:00:00.000Z');
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200 });
    try {
      const response = await request(app).post('/api/rollback').send({ environment: 'staging' });
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ version: 'v1', environment: 'staging' });
      expect((await request(app).get('/api/deployments')).body[0].version).toBe('v1');
      expect(runner).toHaveBeenCalledWith(
        'docker',
        ['compose', '-p', 'autodeploy-staging', 'up', '-d'],
        expect.objectContaining({ env: expect.objectContaining({ AUTODEPLOY_VERSION: 'v1', APP_PORT: '8081' }) })
      );
    } finally {
      global.fetch = originalFetch;
    }
  });
});
