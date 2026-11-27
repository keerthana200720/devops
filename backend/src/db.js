const fs = require('node:fs');
const path = require('node:path');

async function createDatabase(dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'autodeploy.sqlite')) {
  const initializeSqlJs = require('sql.js');
  const SQL = await initializeSqlJs();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }

  const database = dbPath !== ':memory:' && fs.existsSync(dbPath)
    ? new SQL.Database(new Uint8Array(fs.readFileSync(dbPath)))
    : new SQL.Database();
  database.exec('PRAGMA foreign_keys = ON');
  database.exec(`
    CREATE TABLE IF NOT EXISTS pipelines (
      id TEXT PRIMARY KEY,
      target TEXT NOT NULL,
      status TEXT NOT NULL,
      current_stage TEXT,
      version TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      passed_tests INTEGER NOT NULL DEFAULT 0,
      failed_tests INTEGER NOT NULL DEFAULT 0,
      failure_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS pipeline_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      status TEXT NOT NULL,
      duration_ms INTEGER,
      error TEXT,
      UNIQUE(pipeline_id, name)
    );
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pipeline_id TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
      timestamp TEXT NOT NULL,
      stage TEXT NOT NULL,
      severity TEXT NOT NULL,
      message TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deployments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT NOT NULL,
      environment TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      pipeline_id TEXT
    );
  `);
  let flushTimer;
  const persist = () => {
    if (dbPath !== ':memory:') fs.writeFileSync(dbPath, Buffer.from(database.export()));
  };
  const schedulePersist = () => {
    if (dbPath === ':memory:') return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(persist, 200);
    flushTimer.unref();
  };
  const db = {
    exec: (sql) => {
      database.exec(sql);
      schedulePersist();
    },
    prepare: (sql) => ({
      get: (...params) => {
        const statement = database.prepare(sql);
        statement.bind(params);
        const row = statement.step() ? statement.getAsObject() : undefined;
        statement.free();
        return row;
      },
      all: (...params) => {
        const statement = database.prepare(sql);
        statement.bind(params);
        const rows = [];
        while (statement.step()) rows.push(statement.getAsObject());
        statement.free();
        return rows;
      },
      run: (...params) => {
        const statement = database.prepare(sql);
        statement.bind(params);
        while (statement.step()) { /* consume result rows for statements with RETURNING */ }
        statement.free();
        const result = database.exec('SELECT last_insert_rowid() AS id');
        schedulePersist();
        return { lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
      }
    }),
    close: () => {
      clearTimeout(flushTimer);
      persist();
      database.close();
    }
  };
  return db;
}

module.exports = { createDatabase };
