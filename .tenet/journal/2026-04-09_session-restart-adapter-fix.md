# session-restart-adapter-fix

type: journal
source_job: 71a860d2-3473-4565-adf7-282f35df2d48
job_name: Project Scaffold + Docker Compose
created: 2026-04-09T11:43:42.489Z

## Findings

- **event**: Session restart required for MCP adapter change
- **details**: job-1 (Project Scaffold + Docker Compose) failed 3 times because the Tenet MCP server was dispatching to the Codex adapter, which runs in a read-only sandbox. The config was changed to claude-code via `tenet config --agent claude-code` but the MCP server cached the old config from startup. User is closing and reopening the session to restart the MCP server. On resume: job-1 needs to be retried — it has NOT been completed. The scaffold (docker-compose.yml, backend/, frontend/, nginx/) has NOT been created yet. Use `tenet_continue()` to pick up from where we left off.
- **agent_change**: default_agent changed from 'codex' to 'claude-code' in .tenet/.state/config.json
- **retry_count**: 2 of 3 retries used on job-1
- **next_action**: On next session: call tenet_continue() to get job-1 again, then tenet_start_job to dispatch it with the now-active claude-code adapter
