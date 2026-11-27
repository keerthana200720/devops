# AutoDeploy — Automated CI/CD Pipeline for a Web Application

AutoDeploy is a local-first DevOps demonstration project. It combines a React dashboard with a real Express API, SQLite history, automated checks, Docker Compose deployments, a controlled test failure, and GitHub Actions workflows.

> **Deployment scope:** the dashboard deploys to Docker running on the same machine. The GitHub Actions smoke job deploys temporarily to its own hosted runner and tears that deployment down. Neither is a public cloud deployment. The optional manual workflow requires a configured self-hosted runner with Docker.

## Architecture

```text
┌────────────────────────────── Browser ──────────────────────────────┐
│ React + Vite + Tailwind dashboard                                    │
│ Pipeline view · terminal · live logs · health · deployments          │
└──────────────────────────┬───────────────────────────────────────────┘
                           │ REST + Server-Sent Events (/api)
                 ┌─────────▼───────────┐
                 │ Express API         │
                 │ command allowlist   │
                 │ staged pipeline     │
                 └──────┬────────┬─────┘
                        │        └──────── Docker Compose / health checks
                 ┌──────▼─────┐             ┌─────────────────────────┐
                 │ SQLite     │             │ Local app deployment    │
                 │ history    │             │ Nginx → Express + React │
                 └────────────┘             └─────────────────────────┘

GitHub push / pull request → Actions: npm ci → lint → tests → build
                          → Docker image build → ephemeral Compose smoke test
```

## Features

- At-a-glance build, failure, success-rate, and deployment metrics.
- Eight stages with status, elapsed time, failure details, and skipped stages.
- Terminal commands are parsed and allowlisted by the backend; arbitrary shell commands are not executed.
- Pipeline logs are persisted in SQLite and streamed using Server-Sent Events.
- `pipeline fail` sets a test-only environment flag so a named Jest test fails intentionally. The pipeline stops and skips later stages.
- `pipeline retry` starts a normal run; it does not carry forward the demo failure.
- Docker images are tagged with a unique local version. Compose environments use ports 8080, 8081, and 8082.
- Deployment history, environment health, rollback controls, responsive layout, and confirmation/toast feedback.
- Jest and Supertest API tests, Docker health checks, and GitHub Actions CI.

## Technology

| Area | Tools |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, Lucide React |
| Backend | Node.js 20, Express |
| Persistence | SQLite via sql.js (WebAssembly) |
| Testing | Jest, Supertest |
| Containers | Docker, Docker Compose, Nginx |
| Automation | GitHub Actions |

## Prerequisites

- Node.js 20 LTS (npm is included).
- Git and Visual Studio Code.
- Docker Desktop with Docker Compose v2 for pipeline image/deployment stages.
- Windows PowerShell, macOS Terminal, or a Linux shell.

The UI/API can be developed without Docker, but a full pipeline will correctly fail at the Docker image/deployment stage when Docker is unavailable. The dashboard does not present a failed container operation as a successful deployment.

## Run locally

From the project root:

```powershell
npm.cmd install
npm.cmd run dev
```

Open [http://localhost:5173](http://localhost:5173). The Vite development server proxies `/api` requests to the Express API at port 3001. SQLite is created automatically at `backend/data/autodeploy.sqlite`.

To run services in separate VS Code terminals:

```powershell
npm.cmd run dev:api
npm.cmd run dev:web
```

Production build and local API:

```powershell
npm.cmd run build
npm.cmd start
```

The backend reads `PORT`, `DB_PATH`, `DEPLOYMENT_VERSION`, and `AUTODEPLOY_ALLOWED_ORIGINS`. See `.env.example`. The Vite development server proxies to `http://localhost:3001`.

## VS Code setup

1. Open the project folder in VS Code.
2. Open **Terminal → New Terminal** and run `npm.cmd install` (use `npm` in Bash).
3. Run `npm.cmd run dev`; open the URL printed by Vite (default 5173).
4. Keep Docker Desktop running before demonstrating a complete pipeline.
5. To stop the dev servers, focus the terminal running them and press **Ctrl+C**.

## Docker Compose

Start the development deployment:

```powershell
docker compose -p autodeploy-development up -d --build
```

Open [http://localhost:8080](http://localhost:8080), then verify the API:

```powershell
Invoke-RestMethod http://localhost:8080/api/health
```

Stop containers while retaining SQLite data:

```powershell
docker compose -p autodeploy-development down
```

Remove this project's deployment data only when you intentionally want to reset the local deployment history:

```powershell
docker compose -p autodeploy-development down -v
```

The dashboard pipeline builds uniquely tagged Docker images, starts the selected Compose project, and waits for `/api/health`. Development/staging/production are local Compose projects on ports 8080/8081/8082; they are not external hosting environments.

Run pipeline operations from the host development dashboard at `http://localhost:5173` (`npm.cmd run dev` on Windows). The Docker Compose dashboard at port 8080 is for monitoring the deployed app; its backend container is intentionally not connected to the host Docker daemon.

## Pipeline stages and terminal commands

The command parser accepts exact commands and never passes user text to a shell:

| Command | Result |
|---|---|
| `help` | Lists available commands |
| `pipeline run` | Runs the development pipeline |
| `pipeline status` | Returns the current/latest pipeline |
| `pipeline logs` | Returns persisted logs |
| `pipeline fail` | Deliberately fails the demo guard test |
| `pipeline retry` | Retries the latest failed run without failure injection |
| `deploy development`, `deploy staging`, `deploy production` | Starts a previously built successful version in that Compose environment |
| `deployment history` | Lists recorded deployments |
| `rollback development` (also staging/production) | Restores an earlier successful image if one is available |
| `health` | Reports API status |
| `clear` | Clears terminal output in the dashboard |

`pipeline run` proceeds through source validation, dependency installation, lint, tests, frontend/backend build, Docker image creation, Compose deployment, and HTTP health verification. A failure marks remaining stages skipped. Pipeline run targets can also be chosen with the dashboard environment selector.

The main REST API is under `/api`: `GET /health`, `POST /pipelines`, `POST /pipelines/fail`, `POST /pipelines/retry`, `GET /pipelines`, `GET /pipelines/history`, `GET /pipelines/:id`, `GET /pipelines/:id/logs`, `GET /deployments`, `POST /deployments`, `POST /rollback`, `GET /events` (SSE), and `POST /commands`.

## Tests and quality checks

```powershell
npm.cmd run lint
npm.cmd test
npm.cmd run test:ci
npm.cmd run build
```

`pipeline fail` is a runtime demonstration and does not make the regular test suite fail. CI uploads backend coverage output and the frontend build as an artifact.

## GitHub repository and Actions

1. Create an empty repository on GitHub (do not initialize it with another README if you already have this project locally).
2. From the project root, configure the Git remote and push the `main` branch:

   ```powershell
   git init
   git add .
   git commit -m "Initial AutoDeploy project"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
   git push -u origin main
   ```

3. `.github/workflows/ci-cd.yml` runs for pushes to `main` and pull requests. It installs dependencies, lints, tests, builds, creates images, then starts and health-checks an ephemeral Compose deployment on the GitHub runner. That deployment is stopped at job end.
4. `.github/workflows/manual-deploy.yml` is an optional **Actions → Manual local deployment → Run workflow** path. It requires a self-hosted runner registered to the repository, with Docker/Compose installed and access to the intended host. The runner must be online and trusted; do not expose an unsafe self-hosted runner to untrusted pull requests.

No secrets are required by the included local-only workflows. If you later add a registry or cloud provider, create narrowly scoped repository/environment secrets (for example a registry username/token or provider-specific deploy credential), reference them through `${{ secrets.NAME }}`, and never commit them. Configure GitHub environment protection/approvals for production. A cloud destination and secure deployment credentials must be added before claiming a real cloud deployment.

## Demonstration sequence

1. Run `npm.cmd install`, start Docker Desktop, and run `npm.cmd run dev`.
2. In the dashboard choose **development**, then **Run pipeline**. Review all stages, live logs, the newly tagged deployment, and the health panel.
3. In the terminal run `pipeline status`, `pipeline logs`, and `deployment history`.
4. Click **Simulate failure** or enter `pipeline fail`. Confirm the dialog, then show the failed guard test and skipped stages.
5. Run `pipeline retry` and watch the standard pipeline execute again.
6. After two successful distinct versions exist, choose **Rollback** and confirm the target. Rollback requires a previous successful image; it does not manufacture one.
7. Open **Settings** to explain the stack, or use `deploy staging` after a successful staging-target pipeline has created an image.

## Troubleshooting

- **Dashboard says backend is unavailable:** start `npm.cmd run dev` from the project root and confirm port 3001 is free.
- **Pipeline fails with `spawn docker ENOENT`:** run the pipeline from the host dashboard at `http://localhost:5173`, not the Docker-hosted dashboard at port 8080. Start `npm.cmd run dev` in a VS Code terminal where `docker version` succeeds. The app container intentionally has no host Docker daemon access.
- **Pipeline fails at Docker image creation:** start Docker Desktop, wait for the engine to be ready, then retry. Check `docker compose version`.
- **Port is already allocated:** stop the conflicting service or change `APP_PORT` for a one-off Compose deployment. The dashboard pipeline uses 8080/8081/8082 for its named environments.
- **Rollback reports no previous version:** run successful pipelines for that environment with distinct versions first. Failed deployments do not qualify.
- **SQLite data is not appearing:** stop duplicate backend processes before restarting and check that `backend/data` is writable. The SQLite WebAssembly database is flushed to that file while the API runs and on shutdown.
- **GitHub manual workflow stays queued:** a repository administrator must register and start an appropriate self-hosted runner. Hosted runners are used for CI and the temporary smoke deployment.

## Future enhancements

- Connect a real cloud deployment provider and registry with environment-scoped credentials.
- Add role-based access, audit trails, and authenticated remote command execution.
- Add database migrations, richer test reports, and per-environment retention policies.
- Add metrics collection and alert integrations.
- Add deployment approvals and progressive/canary release strategies.
