# AutoDeploy Project Report

## Title

**AutoDeploy – Automated CI/CD Pipeline for a Web Application**

## Abstract

AutoDeploy is a web-based demonstration of how software can be checked, tested, built, containerized, and deployed through a repeatable pipeline. The project provides an interactive dashboard, an Express API, SQLite records, Docker Compose deployment, automated tests, and GitHub Actions automation. Its local deployment design makes the workflow suitable for a classroom demonstration without requiring cloud credentials.

## Problem statement

When developers build and release an application manually, they may forget a test, use different commands on different computers, or deploy code that has not been checked. It can also be difficult to identify where a release failed. A small project is needed to demonstrate a repeatable process that validates code, records its outcome, and reports deployment health.

## Objectives

1. Build a modern interface for viewing pipeline and deployment status.
2. Provide a backend that performs real checks and communicates meaningful errors.
3. Persist pipeline runs, stage results, logs, and deployment records locally.
4. Automate linting, tests, builds, Docker image creation, and a health check.
5. Demonstrate controlled failure and safe retry/rollback behavior.
6. Make the project straightforward to run and explain in a student presentation.

## Methodology

The application is divided into frontend, backend, and delivery layers. The React frontend sends JSON requests to Express and receives live log events with Server-Sent Events. Express validates requests and parses terminal commands using an explicit allowlist. SQLite stores pipeline, stage, log, and deployment data. The pipeline runner invokes fixed project commands rather than executing arbitrary terminal input. Docker Compose builds version-tagged containers and runs the application locally. GitHub Actions repeats code checks and runs a temporary container health-check deployment.

## Architecture

```text
Browser (React/Vite)
       │ HTTP API + SSE
       ▼
Express backend ─── SQLite records
       │
       ├── npm lint / Jest / production build
       └── Docker Compose ─── Nginx frontend + Express API

GitHub push or pull request
       └── GitHub Actions: install → lint → tests → build → images → smoke check
```

## Implementation

The frontend is built with React, Vite, Tailwind CSS, and Lucide icons. It presents pipeline stages, summary metrics, health status, build activity, deployment history, terminal commands, and rollback controls.

The backend uses Node.js and Express. It provides health, pipeline, deployment, rollback, command, and SSE endpoints. SQLite data survives local backend restarts. A pipeline has eight stages: source validation, dependency installation, code quality, automated tests, build, Docker image creation, deployment, and health check. Every stage has a status and elapsed time. A failure halts the run and marks later stages skipped.

The special `pipeline fail` operation sets a controlled environment flag. A Jest guard test observes that flag and fails with an explanatory message. It does not alter source files. A normal retry omits the flag and runs the regular test suite.

Docker Compose serves the built React application through Nginx and routes API calls to Express. Separate named local environments use ports 8080, 8081, and 8082. SQLite is stored in a Compose-managed persistent volume. Rollback selects a previous successful image; if no prior version exists, the operation returns an error.

GitHub Actions runs on pushes to `main` and pull requests. It installs dependencies, lints, tests, builds, builds Docker images, preserves coverage/build artifacts, and verifies a temporary local Compose deployment. The manual deployment workflow targets a self-hosted runner only. Neither workflow claims to publish to a cloud service.

## Results

The completed project provides a working React/Express application with REST endpoints, persistent local records, command validation, streaming logs, automated tests, Docker configuration, and CI workflows. Users can inspect successful and failed stage states, trigger the controlled failure, retry, inspect deployment history, and request a rollback when an earlier successful image exists. A health endpoint reports the backend status, uptime, deployment version, and most recent successful deployment.

To verify results locally, run:

```text
npm.cmd install
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

Docker must be available to complete the image and deployment stages. Without it, the pipeline reports the real command failure and does not mark the deployment successful.

## Conclusion

AutoDeploy demonstrates the main concepts of a CI/CD workflow in a form that can be run and presented locally. It combines automated quality checks, test execution, container builds, deployment health verification, persistent history, and an interface for observing progress. The project is extensible: a real cloud target, registry, approval process, and protected secrets can be added later without misrepresenting the local demonstration as a production cloud deployment.

## Limitations

The local dashboard is intended for a trusted student demonstration and does not implement user accounts or remote authorization. Deployment environments are Docker Compose projects on one machine. GitHub's manual deployment workflow requires a configured self-hosted runner. These choices keep the example safe and reproducible while leaving production security and cloud-provider integration as future work.
