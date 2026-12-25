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
| `SMQ_AUTH_MODE` | `auto` | SQS SigV4 auth mode: `auto`, `strict`, or `none` |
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

Simple Message Queue includes a built-in Streamable HTTP [Model Context Protocol](https://modelcontextprotocol.io/) server at `POST /mcp`. Agents connect directly over HTTPS with an Access Key — no local proxy or sidecar required — and automatically discover all queue tools and read-only resources.

### 1. Create an Access Key

Open the web console → **Access Keys** → **Create Key** (or use your `ADMIN_USERNAME` and `ADMIN_PASSWORD`). Pass the pair as `Authorization: Bearer <access_key_id>:<secret_access_key>` (or `X-API-Key`).

### 2. Connect Your Agent

**Claude Code**

```bash
claude mcp add --transport http smq http://localhost:8080/mcp \
  --header "Authorization: Bearer YOUR_KEY_ID:YOUR_SECRET"
```

**Cursor / Windsurf (`.cursor/mcp.json`)**

```json
{
  "mcpServers": {
    "simple-message-queue": {
      "type": "http",
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_KEY_ID:YOUR_SECRET"
      }
    }
  }
}
```

**VS Code (`.vscode/mcp.json`)**

```json
{
  "servers": {
    "simple-message-queue": {
      "type": "http",
      "url": "http://localhost:8080/mcp",
      "headers": {
        "Authorization": "Bearer ${input:smq_token}"
      }
    }
  },
  "inputs": [
    {
      "type": "promptString",
      "id": "smq_token",
      "description": "Simple MQ Access Key (KEY_ID:SECRET)",
      "password": true
    }
  ]
}
```

### 3. Starter Prompts

```txt
List all queues in Simple MQ and flag any with messages in flight or sitting in a dead-letter queue.
```

```txt
Peek the latest 10 messages in orders-dlq, summarize why they failed, and do not consume them.
```

```txt
Redrive up to 20 messages from orders-dlq back to its source queue and report the updated queue depth.
```

```txt
Create a FIFO queue called billing-events.fifo with content-based deduplication, send a test event in group "smoke", receive it, and delete it.
```

### 4. Agent Rules (`CLAUDE.md` / Cursor Rules)

Add this snippet to your project's `CLAUDE.md` or Cursor Rules so your agent uses Simple MQ safely:

```markdown
- Use the `simple-message-queue` MCP server to inspect queues and debug messages.
- Prefer `peek_messages` over `receive_messages` when investigating failures so messages stay visible to live workers.
- Always confirm before calling `purge_queue` or `delete_queue`.
```

### 5. Tools & Resources

| Tool | Purpose | Mode |
|---|---|---|
| `list_queues` | List queues and live counts (available, in-flight, delayed) | Read-only |
| `get_queue` | Inspect queue attributes, URL, DLQ link, and depth | Read-only |
| `peek_messages` | Inspect messages without locking or consuming them | Read-only |
| `create_queue` | Create a standard or `.fifo` queue (with optional DLQ) | Write |
| `send_message` | Publish a message (delay, FIFO group/dedup supported) | Write |
| `receive_messages` | Poll and lock up to 10 messages (returns `receipt_handle`) | Write |
| `delete_message` | Acknowledge and delete a received message | Destructive |
| `redrive_dlq` | Move dead-letter messages back to their source queue | Write |
| `purge_queue` | Empty all messages from a queue | Destructive |
| `delete_queue` | Permanently delete a queue and its messages | Destructive |

Read-only resources: `smq://queues` (all queues and depths) and `smq://queues/{name}` (attributes + up to 50 peeked messages).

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
