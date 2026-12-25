# Simple Message Queue (Blood)

High-performance, AWS SQS-compatible message queue server written in [Blood](https://github.com/anomalyco/blood) with pure-Blood SQLite (zero CGO) and PostgreSQL storage adapters, full AWS SigV4 authentication, and a redesigned web console.

## Features

- **Dual AWS SQS Wire Protocols** on `POST /`:
  - AWS JSON 1.0 (`application/x-amz-json-1.0`, `X-Amz-Target: AmazonSQS.<Action>`) for AWS SDK v3 & `sqs-consumer`
  - AWS Query / XML 1.0 (`application/x-www-form-urlencoded`, `Action=<Action>`)
- **All 14 SQS Operations**: `CreateQueue`, `DeleteQueue`, `ListQueues`, `GetQueueUrl`, `SendMessage`, `SendMessageBatch`, `ReceiveMessage`, `DeleteMessage`, `DeleteMessageBatch`, `ChangeMessageVisibility`, `ChangeMessageVisibilityBatch`, `GetQueueAttributes`, `SetQueueAttributes`, `PurgeQueue`
- **Production SQS Semantics**:
  - Real zero-spin long polling (`WaitTimeSeconds` 0–20s) via in-process `WaitHub`
  - FIFO queues (`.fifo`) with strictly monotonic 20-digit sequence numbers, message-group head-of-line locking, deterministic content-based deduplication, and 5-minute post-delete deduplication log
  - Dead-Letter Queues (DLQ) with `RedrivePolicy`, automatic background sweeping, manual/batch redrive, and cascade deletion
  - Queue defaults inherited for `VisibilityTimeout`, `DelaySeconds`, and `ReceiveMessageWaitTimeSeconds`
- **Storage Adapters (Zero CGO — all compiled into one single Docker image)**:
  - **SQLite** (default): Pure-Blood `bsqlite` in WAL mode with atomic `BEGIN IMMEDIATE` transactions and SQL-aggregated queue stats
  - **PostgreSQL**: Pure-Blood `pg` with single-CTE `FOR UPDATE SKIP LOCKED ... RETURNING` claims
  - **ScyllaDB Alternator / DynamoDB**: Pure-Blood DynamoDB JSON 1.0 + SigV4 client over `pkg/http` with LWT conditional claims and native TTL for message retention & 5-minute FIFO deduplication
  - **In-Memory** (`memory`): Zero-disk ephemeral adapter for fast local/CI testing
- **Security & Web Console**:
  - Full AWS Signature Version 4 verification (body SHA-256 + canonical headers + constant-time HMAC-SHA256)
  - Cryptographically random `HttpOnly; SameSite=Lax` session tokens for the console
  - Redesigned dark/light SQS Console at `http://localhost:8080` with queue wizard, message inspector drawer, Send & Poll playground, DLQ redrive, and Access Keys + SDK snippet generator

## Quick Start

### Local Development (Blood)

```bash
# Run all unit & deterministic simulation tests
blood test

# Type-check & build optimized native binary
blood check
blood build --release smq_server.main -o ./bin/smq

# Run with SQLite (default)
ADMIN_USERNAME=root ADMIN_PASSWORD=password ./bin/smq

# Run with PostgreSQL
STORAGE_ADAPTER=postgres DATABASE_URL="postgres://user:pass@localhost:5432/db?sslmode=disable" ./bin/smq
```

### Docker

```bash
# SQLite (default)
docker-compose up -d --build

# PostgreSQL
docker-compose -f docker-compose.postgres.yml up -d --build

# ScyllaDB (Alternator)
docker-compose -f docker-compose.scylla.yml up -d --build
```

## Configuration

- `PORT`: Server port (default: `8080`)
- `BASE_URL`: Base URL returned in `QueueUrl` (default: `http://localhost:PORT`)
- `STORAGE_ADAPTER`: `sqlite` (default), `postgres`, `scylla`, `dynamodb`, or `memory`
- `SQLITE_DB_PATH`: SQLite database path (default: `./smq.db`)
- `DATABASE_URL`: PostgreSQL connection URL (or `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_SCHEMA`)
- `SCYLLA_ENDPOINT`: ScyllaDB Alternator or DynamoDB endpoint (default: `http://localhost:8000`; also supports `SCYLLA_ACCESS_KEY`, `SCYLLA_SECRET_KEY`, `SCYLLA_REGION`, `SCYLLA_TABLE_PREFIX`)
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: Console login credentials (also accepted for SigV4 when set)
- `SMQ_AUTH_MODE`: `auto` (default), `sigv4`, or `open`

## Workspace Layout

- `packages/smq-core`: Pure domain models, RFC 1321 MD5, AWS `MD5OfMessageAttributes`, canonical SHA-256 dedup, FIFO validation/sequence generator, AWS SigV4, `SmqStorage` service
- `packages/smq-protocol`: Unified AWS JSON 1.0 + Form/XML 1.0 codecs
- `packages/smq-engine`: Protocol-agnostic SQS engine, `WaitHub` long polling, in-memory `MemStorage` layer
- `packages/smq-storage-sqlite`: Pure-Blood SQLite 3 storage adapter (`bsqlite`)
- `packages/smq-storage-pg`: Pure-Blood PostgreSQL storage adapter (`pg`)
- `packages/smq-server`: HTTP server (`http`), config, session/SigV4 auth, dashboard API, startup
- `src/templates/`: Redesigned SMQ Console UI (`login.html`, `dashboard.html`, `queue-details.html`)
- `integration/`: End-to-end AWS SDK v3 + `sqs-consumer` Jest integration test suite
