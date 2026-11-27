const { createApp } = require('./app');

const port = Number(process.env.PORT || 3001);
createApp().then((app) => {
  const server = app.listen(port, () => {
    process.stdout.write(`AutoDeploy API listening on http://localhost:${port}\n`);
  });

  function shutdown() {
    server.close(() => {
      app.locals.db.close();
      process.exit(0);
    });
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}).catch((error) => {
  process.stderr.write(`Could not start AutoDeploy API: ${error.message}\n`);
  process.exitCode = 1;
});
