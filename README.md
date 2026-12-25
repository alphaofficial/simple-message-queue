# Simple Message Queue

An AWS SQS-compatible message queue server with pluggable storage backends and a built-in web console.

## Contents

- [Quick Start](#quick-start)
- [Storage Backends](#storage-backends)
- [Configuration](#configuration)
- [Client Usage](#client-usage)
- [AI Agents & MCP](#ai-agents--mcp)
- [Supported SQS Operations](#supported-sqs-operations)
- [Development & Testing](#development--testing)
- [License](#license)

## Quick Start

```bash
docker compose up -d
```

- **SQS endpoint:** `http://localhost:8080`
- **Web console:** `http://localhost:8080`
- **MCP endpoint:** `http://localhost:8080/mcp`

## Storage Backends

Select a backend with `STORAGE_ADAPTER`. All adapters are compiled into the same binary and Docker image.

### SQLite (default)

```bash
docker compose up -d
```

### PostgreSQL

```bash
docker compose -f docker-compose.postgres.yml up -d
```

### ScyllaDB (Alternator) / DynamoDB

```bash
docker compose -f docker-compose.scylla.yml up -d
```

### In-Memory

```bash
STORAGE_ADAPTER=memory ./bin/smq
```

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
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

## Client Usage

Point any AWS SQS SDK at `http://localhost:8080` (both JSON 1.0 and Query XML protocols are supported).

```typescript
import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";

const sqs = new SQSClient({
  region: "us-east-1",
  endpoint: "http://localhost:8080",
  credentials: { accessKeyId: "fake", secretAccessKey: "fake" }
});

await sqs.send(new SendMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MessageBody: JSON.stringify({ id: "123", data: "Hello World" })
}));

const { Messages = [] } = await sqs.send(new ReceiveMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MaxNumberOfMessages: 10,
  WaitTimeSeconds: 20
}));

for (const message of Messages) {
  await sqs.send(new DeleteMessageCommand({
    QueueUrl: "http://localhost:8080/my-queue",
    ReceiptHandle: message.ReceiptHandle
  }));
}
```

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

See [docs/mcp.md](docs/mcp.md) for Cursor/VS Code configs, `CLAUDE.md` rules, and the full list of 10 tools and resources.

## Supported SQS Operations

- **Queues:** `CreateQueue`, `DeleteQueue`, `ListQueues`, `GetQueueUrl`, `GetQueueAttributes`, `SetQueueAttributes`, `PurgeQueue`
- **Messages:** `SendMessage`, `SendMessageBatch`, `ReceiveMessage`, `DeleteMessage`, `DeleteMessageBatch`, `ChangeMessageVisibility`, `ChangeMessageVisibilityBatch`
- **Semantics:** Standard and FIFO (`.fifo`) queues, message group locking, content-based & 5-minute deduplication, delivery delays, long polling (`WaitTimeSeconds` up to 20s), dead-letter queues (`RedrivePolicy` + redrive), and AWS SigV4 authentication.

## Development & Testing

```bash
# Build native release binary
blood build --release smq_server.main -o ./bin/smq

# Run with live template reload
SMQ_DEV=1 ADMIN_USERNAME=root ADMIN_PASSWORD=password ./bin/smq

# Unit and shared storage contract tests
blood test

# End-to-end AWS SDK v3 suite (memory | sqlite | postgres | scylla | all)
./scripts/test-e2e.sh all
```

## License

MIT. See [LICENSE](LICENSE).
