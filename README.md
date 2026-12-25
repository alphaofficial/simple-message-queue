# Simple Message Queue

SQS-compatible queue server with storage adapters for SQLite, PostgreSQL, ScyllaDB (Alternator / DynamoDB), and in-memory storage.

## Contents

- [Usage](#usage)
  - [Docker](#docker)
  - [Local Development](#local-development)
  - [Configuration](#configuration)
- [Example](#example)
- [Tests](#tests)

## Usage

### Docker

```bash
# SQLite (default)
docker compose up -d

# PostgreSQL
docker compose -f docker-compose.postgres.yml up -d

# ScyllaDB (Alternator)
docker compose -f docker-compose.scylla.yml up -d
```

The server and web dashboard listen on `http://localhost:8080`.

### Local Development

```bash
blood build --release smq_server.main -o ./bin/smq

# SQLite (default)
./bin/smq

# PostgreSQL
STORAGE_ADAPTER=postgres DATABASE_URL="postgres://user:pass@localhost/db" ./bin/smq

# ScyllaDB Alternator / DynamoDB
STORAGE_ADAPTER=scylla SCYLLA_ENDPOINT="http://localhost:8000" ./bin/smq

# In-memory
STORAGE_ADAPTER=memory ./bin/smq
```

### Configuration

- `STORAGE_ADAPTER`: `sqlite` (default), `postgres`, `scylla`, `dynamodb`, or `memory`
- `SQLITE_DB_PATH`: SQLite file path (default: `./smq.db`)
- `DATABASE_URL`: PostgreSQL connection string
- `SCYLLA_ENDPOINT`: ScyllaDB Alternator or DynamoDB endpoint URL
- `SCYLLA_ACCESS_KEY` / `SCYLLA_SECRET_KEY` / `SCYLLA_REGION`: Credentials and region for ScyllaDB / DynamoDB (default region: `us-east-1`)
- `PORT`: Server port (default: `8080`)
- `BASE_URL`: Base URL for queue URLs (default: `http://localhost:PORT`)
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: Web dashboard credentials
- `SMQ_AUTH_MODE`: `auto` (default), `strict`, or `none`
- `SMQ_DEV`: Set to `1` for live template reload during development

## Example

### TypeScript (AWS SDK v3)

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
  console.log("Received:", message.Body);
  await sqs.send(new DeleteMessageCommand({
    QueueUrl: "http://localhost:8080/my-queue",
    ReceiptHandle: message.ReceiptHandle
  }));
}
```

## Tests

```bash
# Unit and shared storage contract tests
blood test

# End-to-end AWS SDK v3 suite (memory | sqlite | postgres | scylla | all)
./scripts/test-e2e.sh all
```
