# research-fastapi-react-docker-compose

type: knowledge
source_job: 00000000-0000-0000-0000-000000000000
job_name: unknown
confidence: decision-only
created: 2026-04-09T11:28:59.255Z

## Findings

- **topic**: FastAPI + React + Docker Compose production architecture
- **key_findings**: ["Standard pattern: Nginx reverse proxy in front, routing /api/* to FastAPI (Uvicorn), /* to React static files","Single entry point via Nginx eliminates CORS complexity - all requests appear same-origin","FastAPI official recommends single Uvicorn process per container for Docker deployment","Use --proxy-headers when running behind a reverse proxy","JWT-based auth is standard - use python-jose for JWT, passlib with bcrypt for password hashing","SQLAlchemy + alembic for database migrations with PostgreSQL","React build output served as static files from Nginx container OR separate container"]
- **recommended_approach**: 4-container Docker Compose: (1) nginx:alpine as reverse proxy on port <PORT>, (2) FastAPI backend on internal port 8000, (3) PostgreSQL on internal port 5432, (4) Redis on internal port 6379. React builds to static files served by Nginx. For dev: add hot-reload with volume mounts.
- **docker_compose_structure**: nginx (port <PORT>) -> FastAPI (8000) for /api/*, static React files for /*. PostgreSQL with named volume for data persistence. Redis with optional persistence.
- **confidence**: [research-verified]
