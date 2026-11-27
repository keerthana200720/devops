const { PORTS, runCommand } = require('./pipeline');

class DeploymentService {
  constructor({ db, rootDir, commandRunner = runCommand }) {
    this.db = db;
    this.rootDir = rootDir;
    this.commandRunner = commandRunner;
  }

  list() {
    return this.db.prepare('SELECT id, version, environment, status, created_at AS createdAt, pipeline_id AS pipelineId FROM deployments ORDER BY id DESC LIMIT 50').all();
  }

  async deploy(environment) {
    const build = this.db.prepare(
      "SELECT version FROM pipelines WHERE target = ? AND status = 'success' ORDER BY started_at DESC LIMIT 1"
    ).get(environment);
    if (!build) throw new Error(`No successful ${environment} pipeline image is available. Run a pipeline for this environment first.`);
    await this.commandRunner('docker', ['compose', '-p', `autodeploy-${environment}`, 'up', '-d'], {
      cwd: this.rootDir,
      env: { ...process.env, AUTODEPLOY_VERSION: build.version, APP_PORT: PORTS[environment] }
    });
    const response = await fetch(`http://127.0.0.1:${PORTS[environment]}/api/health`, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Deployment started but health check returned HTTP ${response.status}.`);
    this.db.prepare('INSERT INTO deployments (version, environment, status, created_at) VALUES (?, ?, ?, ?)')
      .run(build.version, environment, 'success', new Date().toISOString());
    return { version: build.version, environment };
  }

  async rollback(environment) {
    const previous = this.db.prepare(
      "SELECT version, environment, MAX(id) AS id FROM deployments WHERE environment = ? AND status = 'success' GROUP BY version ORDER BY id DESC LIMIT 2"
    ).all(environment);
    if (previous.length < 2) throw new Error(`No previous successful ${environment} deployment is available to roll back to.`);
    const restore = previous[1];
    await this.commandRunner('docker', ['compose', '-p', `autodeploy-${environment}`, 'up', '-d'], {
      cwd: this.rootDir,
      env: { ...process.env, AUTODEPLOY_VERSION: restore.version, APP_PORT: PORTS[environment] }
    });
    const response = await fetch(`http://127.0.0.1:${PORTS[environment]}/api/health`, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Rollback container started but health check returned HTTP ${response.status}.`);
    this.db.prepare('INSERT INTO deployments (version, environment, status, created_at) VALUES (?, ?, ?, ?)')
      .run(restore.version, environment, 'success', new Date().toISOString());
    return { version: restore.version, environment };
  }
}

module.exports = { DeploymentService };
