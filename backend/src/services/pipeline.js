const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { nanoid } = require('nanoid');

const STAGES = [
  'Source Code Checkout',
  'Dependency Installation',
  'Code Quality',
  'Automated Testing',
  'Build',
  'Docker Image Creation',
  'Deployment',
  'Health Check'
];
const ENVIRONMENTS = ['development', 'staging', 'production'];
const PORTS = { development: '8080', staging: '8081', production: '8082' };

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      shell: process.platform === 'win32',
      windowsHide: true
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      options.onOutput?.(text, 'info');
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      output += text;
      options.onOutput?.(text, 'warn');
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(output);
      else {
        const error = new Error(`${command} exited with code ${code}${output ? `: ${output.trim().slice(-1200)}` : ''}`);
        error.output = output;
        reject(error);
      }
    });
  });
}

class PipelineService {
  constructor({ db, rootDir, log, commandRunner = runCommand, healthCheck }) {
    this.db = db;
    this.rootDir = rootDir;
    this.log = log;
    this.commandRunner = commandRunner;
    this.healthCheck = healthCheck || ((url, id, stage) => this.waitForHealth(url, id, stage));
    this.active = false;
  }

  get latest() {
    return this.db.prepare('SELECT * FROM pipelines ORDER BY rowid DESC LIMIT 1').get() || null;
  }

  get(id) {
    const pipeline = this.db.prepare('SELECT * FROM pipelines WHERE id = ?').get(id);
    if (!pipeline) return null;
    return {
      ...pipeline,
      stages: this.db.prepare('SELECT name, status, duration_ms AS durationMs, error FROM pipeline_stages WHERE pipeline_id = ? ORDER BY id').all(id)
    };
  }

  getLogs(id) {
    return this.db.prepare('SELECT id, timestamp, stage, severity, message FROM logs WHERE pipeline_id = ? ORDER BY id').all(id);
  }

  writeLog(id, stage, message, severity = 'info') {
    const timestamp = new Date().toISOString();
    const line = String(message).replace(/\r/g, '').trim();
    if (!line) return;
    const result = this.db.prepare('INSERT INTO logs (pipeline_id, timestamp, stage, severity, message) VALUES (?, ?, ?, ?, ?)')
      .run(id, timestamp, stage, severity, line);
    this.log({ id: Number(result.lastInsertRowid), pipelineId: id, timestamp, stage, severity, message: line });
  }

  async start({ target = 'development', simulateFailure = false } = {}) {
    if (!ENVIRONMENTS.includes(target)) throw new Error('Choose development, staging, or production as the target environment.');
    if (this.active) throw new Error('A pipeline is already running. Check its status before starting another.');
    this.active = true;
    const id = nanoid(12);
    const version = `local-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${id.slice(0, 5)}`;
    const startedAt = new Date().toISOString();
    this.db.prepare('INSERT INTO pipelines (id, target, status, version, started_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, target, 'running', version, startedAt);
    for (const stage of STAGES) {
      this.db.prepare('INSERT INTO pipeline_stages (pipeline_id, name, status) VALUES (?, ?, ?)')
        .run(id, stage, 'pending');
    }
    this.writeLog(id, 'Pipeline', `Pipeline ${id} started for ${target} (${version}).`);
    this.execute(id, { target, version, simulateFailure }).catch((error) => {
      this.writeLog(id, 'Pipeline', `Unexpected pipeline error: ${error.message}`, 'error');
      this.db.prepare("UPDATE pipelines SET status = 'failed', completed_at = ?, failure_reason = ? WHERE id = ?")
        .run(new Date().toISOString(), error.message, id);
      this.active = false;
    });
    return this.get(id);
  }

  async execute(id, { target, version, simulateFailure }) {
    let failure = null;
    try {
      await this.stage(id, STAGES[0], async () => {
        if (!fs.existsSync(path.join(this.rootDir, 'package.json'))) throw new Error('Project root package.json was not found.');
        this.writeLog(id, STAGES[0], 'Using the checked-out project working tree. GitHub Actions performs checkout before running CI.');
        try {
          const output = await this.commandRunner('git', ['rev-parse', '--short', 'HEAD'], { cwd: this.rootDir });
          this.writeLog(id, STAGES[0], `Source revision: ${output.trim()}`);
        } catch (_error) {
          this.writeLog(id, STAGES[0], 'No Git commit is available in this local folder; continuing with the current source files.', 'warn');
        }
      });
      await this.stage(id, STAGES[1], async () => {
        this.writeLog(id, STAGES[1], 'Installing workspace dependencies with npm.');
        await this.command('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--include=dev'], id, STAGES[1]);
      });
      await this.stage(id, STAGES[2], async () => {
        await this.command('npm', ['run', 'lint'], id, STAGES[2]);
      });
      await this.stage(id, STAGES[3], async () => {
        const env = { ...process.env };
        if (simulateFailure) env.AUTODEPLOY_SIMULATE_TEST_FAILURE = '1';
        else delete env.AUTODEPLOY_SIMULATE_TEST_FAILURE;
        try {
          const output = await this.command('npm', ['run', 'test:ci'], id, STAGES[3], env);
          this.recordTestSummary(id, output, false);
        } catch (error) {
          this.recordTestSummary(id, error.output || error.message, true);
          throw error;
        }
      });
      await this.stage(id, STAGES[4], async () => {
        await this.command('npm', ['run', 'build'], id, STAGES[4]);
      });
      await this.stage(id, STAGES[5], async () => {
        await this.command('docker', ['compose', 'build'], id, STAGES[5], {
          ...process.env,
          AUTODEPLOY_VERSION: version,
          APP_PORT: PORTS[target]
        });
      });
      await this.stage(id, STAGES[6], async () => {
        const now = new Date().toISOString();
        this.db.prepare('INSERT INTO deployments (version, environment, status, created_at, pipeline_id) VALUES (?, ?, ?, ?, ?)')
          .run(version, target, 'deploying', now, id);
        await this.command('docker', ['compose', '-p', `autodeploy-${target}`, 'up', '-d'], id, STAGES[6], {
          ...process.env,
          AUTODEPLOY_VERSION: version,
          APP_PORT: PORTS[target]
        });
      });
      await this.stage(id, STAGES[7], async () => {
        await this.healthCheck(`http://127.0.0.1:${PORTS[target]}/api/health`, id, STAGES[7]);
        this.db.prepare("UPDATE deployments SET status = 'success' WHERE pipeline_id = ?").run(id);
      });
      this.db.prepare("UPDATE pipelines SET status = 'success', current_stage = NULL, completed_at = ? WHERE id = ?")
        .run(new Date().toISOString(), id);
      this.writeLog(id, 'Pipeline', `Pipeline completed. ${target} is healthy at http://localhost:${PORTS[target]}.`);
    } catch (error) {
      failure = error;
      const stage = this.db.prepare("SELECT name FROM pipeline_stages WHERE pipeline_id = ? AND status = 'failed' ORDER BY id DESC LIMIT 1").get(id)?.name
        || this.db.prepare('SELECT current_stage FROM pipelines WHERE id = ?').get(id)?.current_stage
        || 'Pipeline';
      this.db.prepare("UPDATE pipeline_stages SET status = 'failed', error = ? WHERE pipeline_id = ? AND name = ?")
        .run(error.message, id, stage);
      const deployment = this.db.prepare("SELECT id FROM deployments WHERE pipeline_id = ?").get(id);
      if (deployment) this.db.prepare("UPDATE deployments SET status = 'failed' WHERE id = ?").run(deployment.id);
      this.writeLog(id, stage, error.message, 'error');
      this.writeLog(id, stage, simulateFailure && stage === STAGES[3]
        ? 'Controlled demo failure: Demo failure guard test failed because pipeline fail was requested. Correct by running pipeline retry.'
        : 'Pipeline stopped at the first failed stage. Review the error above, correct it, then retry.', 'error');
      this.db.prepare("UPDATE pipeline_stages SET status = 'skipped' WHERE pipeline_id = ? AND status = 'pending'").run(id);
      this.db.prepare('UPDATE pipelines SET status = ?, current_stage = ?, completed_at = ?, failure_reason = ? WHERE id = ?')
        .run('failed', stage, new Date().toISOString(), error.message, id);
    } finally {
      this.active = false;
    }
    if (failure) return;
  }

  async stage(id, name, action) {
    this.db.prepare("UPDATE pipeline_stages SET status = 'running' WHERE pipeline_id = ? AND name = ?").run(id, name);
    this.db.prepare('UPDATE pipelines SET current_stage = ? WHERE id = ?').run(name, id);
    this.writeLog(id, name, `Stage started: ${name}.`);
    const started = Date.now();
    try {
      await action();
      const duration = Date.now() - started;
      this.db.prepare("UPDATE pipeline_stages SET status = 'success', duration_ms = ? WHERE pipeline_id = ? AND name = ?")
        .run(duration, id, name);
      this.writeLog(id, name, `Stage completed in ${duration} ms.`);
    } catch (error) {
      const duration = Date.now() - started;
      this.db.prepare("UPDATE pipeline_stages SET status = 'failed', duration_ms = ?, error = ? WHERE pipeline_id = ? AND name = ?")
        .run(duration, error.message, id, name);
      throw error;
    }
  }

  async command(command, args, id, stage, env) {
    try {
      return await this.commandRunner(command, args, {
        cwd: this.rootDir,
        env,
        onOutput: (text, severity) => {
          text.split(/\r?\n/).forEach((line) => this.writeLog(id, stage, line, severity));
        }
      });
    } catch (error) {
      if (command === 'docker' && error.code === 'ENOENT') {
        throw new Error('Docker CLI is unavailable in this runtime. Run the pipeline from the Windows host dashboard at http://localhost:5173 with Docker Desktop running; the app container is not connected to the host Docker daemon.');
      }
      throw error;
    }
  }

  recordTestSummary(id, output, failedRun) {
    const summary = String(output).split(/\r?\n/).filter((line) => /^\s*Tests:/.test(line)).pop() || '';
    const passed = summary.match(/(\d+) passed/);
    const failed = summary.match(/(\d+) failed/);
    const passedCount = Number(passed?.[1] || 0);
    const failedCount = Number(failed?.[1] || (failedRun ? 1 : 0));
    this.db.prepare('UPDATE pipelines SET passed_tests = ?, failed_tests = ? WHERE id = ?')
      .run(passedCount, failedCount, id);
    this.writeLog(id, STAGES[3], `Test summary: ${passedCount} passed, ${failedCount} failed.`);
  }

  async waitForHealth(url, id, stage) {
    const deadline = Date.now() + 30000;
    let lastError;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(2500) });
        if (response.ok) {
          this.writeLog(id, stage, `Health endpoint responded with HTTP ${response.status}.`);
          return;
        }
        lastError = new Error(`Health endpoint returned HTTP ${response.status}.`);
      } catch (error) {
        lastError = error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`Health check failed at ${url}: ${lastError?.message || 'timed out'}.`);
  }
}

module.exports = { PipelineService, STAGES, ENVIRONMENTS, PORTS, runCommand };
