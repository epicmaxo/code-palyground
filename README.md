# CodePlay

**A simple AI-enabled coding playground for writing, running, and experimenting with code in one workspace.**

CodePlay brings a browser-based code editor, an integrated terminal, isolated code execution, and an AI coding assistant into one place. It is designed to make trying ideas, learning, and working through programming tasks feel straightforward.

## What it includes

- **Code editor:** Monaco-based editor with a familiar development experience.
- **AI coding assistant:** Ask coding questions and get help from Google Gemini or OpenAI.
- **Multi-language execution:** Run code across 22+ configured programming languages.
- **Automatic language detection:** Detects languages using file extensions, shebangs, and source patterns.
- **Integrated terminal:** Interactive terminal sessions powered by WebSockets and xterm.
- **Workspace and files:** Organize files and work within a persistent workspace.
- **Execution controls:** Configurable timeouts and container resource limits.
- **Docker-based isolation:** Run submitted programs in separate containers with network access disabled by default.

## Architecture

The project has two main applications:

| Component | Technology | Purpose |
| --- | --- | --- |
| Frontend | Next.js, React, TypeScript, Tailwind CSS | Browser-based editor and playground interface |
| Backend | Node.js, Express, WebSockets | API, AI integrations, workspace management, and execution orchestration |
| Code execution | Docker | Runs programs in language-specific containers |
| Editor | Monaco Editor | Code editing |
| Terminal | xterm.js | Interactive terminal interface |
| AI providers | Google Gemini and OpenAI | AI coding assistance |

## Getting started

### Prerequisites

- Node.js and npm
- Docker Engine (with Docker Compose)
- A Google Gemini API key and/or an OpenAI API key

Docker is required for the container-based code execution engine.

### 1. Clone the repository

```bash
git clone https://github.com/epicmaxo/code-palyground.git
cd code-palyground
```

### 2. Configure environment variables

Create a root-level `.env` file using the example:

```bash
cp .env.example .env
```

Add at least one AI provider key:

```env
GEMINI_API_KEY=your_gemini_api_key
OPENAI_API_KEY=your_openai_api_key

BACKEND_URL=http://localhost:4000
EXEC_TIMEOUT_MS=300000
CONTAINER_MEMORY=512m
CONTAINER_CPUS=1.0
CONTAINER_PIDS=100
```

You can configure either provider or both. Keep API keys private; never commit your real `.env` file.

### 3. Run with Docker Compose

From the repository root:

```bash
docker compose up --build
```

The frontend and backend are exposed on:

- Frontend: http://localhost:3000
- Backend API: http://localhost:4000

Stop the services with:

```bash
docker compose down
```

### Run services separately

If you prefer to run the services outside Docker Compose, install dependencies in each application.

Backend:

```bash
cd backend
npm install
npm start
```

Frontend (in a second terminal):

```bash
cd frontend
npm install
npm run dev
```

Configure the frontend's backend URL using the environment configuration expected by the frontend. Docker Compose uses the root `.env` and `BACKEND_URL` setting.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Google Gemini API key | Empty |
| `OPENAI_API_KEY` | OpenAI API key | Empty |
| `BACKEND_URL` | Backend URL used by the frontend | `http://localhost:4000` |
| `HOST_WORKSPACES_DIR` | Absolute host path for workspace mounts in Docker deployments | Auto-resolved locally |
| `EXEC_TIMEOUT_MS` | Maximum execution time in milliseconds | `300000` |
| `CONTAINER_MEMORY` | Memory limit per execution container | `512m` |
| `CONTAINER_CPUS` | CPU limit per execution container | `1.0` |
| `CONTAINER_PIDS` | Maximum process count per execution container | `100` |

See [`.env.example`](.env.example) for the full configuration notes and [`DEPLOYMENT.md`](DEPLOYMENT.md) for deployment instructions.

## Security notes

Code execution is powerful and must be treated as an untrusted workload.

- Keep the playground and its API behind appropriate access controls when deploying publicly.
- Do not expose Docker's daemon socket to users or untrusted services. The backend requires Docker access to create execution containers; protect that backend accordingly.
- Review container limits, filesystem access, network policy, and cleanup behavior before running untrusted code in production.
- Store AI provider keys in environment variables or a secrets manager. Do not commit credentials.
- The included Docker setup is a starting point, not a substitute for a security review or hardened multi-tenant sandbox.

## Project status

CodePlay is an evolving project. Configuration and supported execution environments may change as development continues.

## Contributing

Issues, bug reports, and pull requests are welcome. For substantial changes, open an issue first to discuss the proposed direction.

## License

No license has been specified for this repository yet. Until a license is added, standard copyright restrictions apply; do not assume the code is open for unrestricted reuse.
