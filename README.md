<h1 align="center">Simple Message Queue</h1>

<p align="center">
  <a href="https://github.com/alphaofficial/simple-message-queue"><img src="https://img.shields.io/github/stars/alphaofficial/simple-message-queue?style=flat&amp;label=%E2%98%85&amp;color=08C" alt="GitHub stars" /></a>
  <a href="https://github.com/alphaofficial/simple-message-queue/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/alphaofficial/simple-message-queue/ci.yml?branch=main&amp;label=CI&amp;style=flat" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-08C?style=flat" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/SQS-JSON%201.0%20%7C%20Query%20XML-4493F8?style=flat" alt="AWS SQS JSON 1.0 and Query XML" />
</p>

<h2 align="center">Self-hosted AWS SQS. Built for humans and AI agents.</h2>

<p align="center">
  Drop-in AWS SQS-compatible message queue compiled to a single native binary. Pluggable storage backends, a built-in web console, and a native Streamable HTTP MCP server out of the box.
</p>

<h3 align="center">
  <a href="#quick-start"><ins>Quick Start</ins></a> &nbsp;·&nbsp;
  <a href="#storage-backends"><ins>Storage Backends</ins></a> &nbsp;·&nbsp;
  <a href="#ai-agents--mcp"><ins>AI Agents &amp; MCP</ins></a> &nbsp;·&nbsp;
  <a href="#configuration"><ins>Configuration</ins></a>
</h3>

---

## Features

- **Drop-in AWS SQS compatibility** — Works with official AWS SDKs (Node/TS, Python `boto3`, Go, Java, Rust) over both JSON 1.0 and Query XML protocols, including SigV4 authentication.
- **Standard & FIFO queues** — Message group locking, content-based & 5-minute deduplication, delivery delays, long polling (`WaitTimeSeconds` up to 20s), visibility timeouts, batch operations, and dead-letter queues with redrive.
- **Pluggable storage** — Switch between `sqlite`, `postgres`, `scylla` (Alternator / DynamoDB), or `memory` with one environment variable. All adapters ship in the same binary and Docker image.
- **Built-in web console** — Create queues, inspect and send messages, redrive DLQs, manage Access Keys, and copy ready-to-run SDK/MCP snippets at `/`.
- **Native MCP server** — Expose your queues to Claude Code, Cursor, VS Code, or any MCP client at `POST /mcp` with zero sidecars.

---

## Quick Start

```bash
docker compose up -d
```

Or run the published container directly:

```bash
docker run -d --name smq -p 8080:8080 \
  -e ADMIN_USERNAME=root \
  -e ADMIN_PASSWORD=password \
  ghcr.io/alphaofficial/simple-message-queue:latest
```

- **SQS endpoint:** `http://localhost:8080`
- **Web console:** `http://localhost:8080`
- **MCP endpoint:** `http://localhost:8080/mcp`
- **Health check:** `http://localhost:8080/health`

---

## Storage Backends

Select a backend with `STORAGE_ADAPTER`.

| Backend | `STORAGE_ADAPTER` | Best for | Command |
|---|---|---|---|
| **SQLite** (default) | `sqlite` | Single-node, sub-ms latency, zero extra infra | `docker compose up -d` |
| **PostgreSQL** | `postgres` | Multi-replica HA, existing Postgres & backups | `docker compose -f docker-compose.postgres.yml up -d` |
| **ScyllaDB / DynamoDB** | `scylla` / `dynamodb` | Multi-replica HA over Alternator / DynamoDB API | `docker compose -f docker-compose.scylla.yml up -d` |
| **In-Memory** | `memory` | Ephemeral local tests and CI | `STORAGE_ADAPTER=memory ./bin/smq` |

---

## Client Usage

Point any AWS SQS SDK at `http://localhost:8080`:

```typescript
import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";

const sqs = new SQSClient({
  region: "us-east-1",
  endpoint: "http://localhost:8080",
  credentials: { accessKeyId: "YOUR_KEY_ID", secretAccessKey: "YOUR_SECRET" },
});

await sqs.send(new SendMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MessageBody: JSON.stringify({ id: "123", data: "Hello World" }),
}));

const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MaxNumberOfMessages: 10,
  WaitTimeSeconds: 20,
}));

for (const message of Messages) {
  await sqs.send(new DeleteMessageCommand({
    QueueUrl: "http://localhost:8080/my-queue",
    ReceiptHandle: message.ReceiptHandle,
  }));
}
```

---

## AI Agents & MCP

Simple Message Queue exposes a built-in Streamable HTTP [MCP](https://modelcontextprotocol.io/) server at `POST /mcp` authenticated with any Access Key (`Authorization: Bearer <key_id>:<secret>`).

```bash
claude mcp add --transport http smq http://localhost:8080/mcp \
  --header "Authorization: Bearer YOUR_KEY_ID:YOUR_SECRET"
```

Starter prompt:

```txt
List all queues in Simple MQ, peek any messages sitting in a dead-letter queue without consuming them, and summarize what failed.
```

See [docs/mcp.md](docs/mcp.md) for Cursor and VS Code configs, `CLAUDE.md` rules, and the full list of 10 tools and resources.

---

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8080` | HTTP listen port |
| `BASE_URL` | `http://localhost:PORT` | Base URL returned in queue URLs |
| `STORAGE_ADAPTER` | `sqlite` | `sqlite`, `postgres`, `scylla`, `dynamodb`, or `memory` |
| `SQLITE_DB_PATH` | `./smq.db` | SQLite database file path |
| `DATABASE_URL` | — | PostgreSQL connection string (`postgres` adapter) |
| `SCYLLA_ENDPOINT` | `http://localhost:8000` | ScyllaDB Alternator or DynamoDB endpoint URL |
| `SCYLLA_ACCESS_KEY` | — | Access key for ScyllaDB / DynamoDB |
| `SCYLLA_SECRET_KEY` | — | Secret key for ScyllaDB / DynamoDB |
| `SCYLLA_REGION` | `us-east-1` | Signing region for ScyllaDB / DynamoDB |
| `SCYLLA_TABLE_PREFIX` | `smq_` | Table name prefix for ScyllaDB / DynamoDB |
| `ADMIN_USERNAME` | — | Web console admin username |
| `ADMIN_PASSWORD` | — | Web console admin password |
| `SMQ_AUTH_MODE` | `auto` | Auth mode: `auto`, `sigv4`, or `open` |
| `SMQ_DEV` | — | Set to `1` for SSE-backed live template reload |

---

## Supported SQS Operations

- **Queues:** `CreateQueue`, `DeleteQueue`, `ListQueues`, `GetQueueUrl`, `GetQueueAttributes`, `SetQueueAttributes`, `PurgeQueue`
- **Messages:** `SendMessage`, `SendMessageBatch`, `ReceiveMessage`, `DeleteMessage`, `DeleteMessageBatch`, `ChangeMessageVisibility`, `ChangeMessageVisibilityBatch`

---

## Developing

```bash
# Build native release binary
blood build --release smq_server.main -o ./bin/smq

# Run with live template reload
SMQ_DEV=1 ADMIN_USERNAME=root ADMIN_PASSWORD=password ./bin/smq

# Unit and shared storage contract tests
blood test

# End-to-end AWS SDK v3 + MCP suite (memory | sqlite | postgres | scylla | all)
./scripts/test-e2e.sh all
```

---

## License

Simple Message Queue is free and open source under the [MIT License](LICENSE).
