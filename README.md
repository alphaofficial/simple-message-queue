# Simple Message Queue

SQS SDK-compatible queue server with storage adapters for SQLite, PostgreSQL, ScyllaDB (Alternator), and in-memory storage.

## Usage

### Docker

#### SQLite (Default)
```bash
docker compose up -d
```

#### PostgreSQL
```bash
docker compose -f docker-compose.postgres.yml up -d
```

#### ScyllaDB (Alternator)
```bash
docker compose -f docker-compose.scylla.yml up -d
```

The server will be available at `http://localhost:8080`.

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

Environment variables:
- `STORAGE_ADAPTER`: `sqlite` (default), `postgres`, `scylla`, `dynamodb`, or `memory`
- `SQLITE_DB_PATH`: Path to SQLite database file (default: `./smq.db`)
- `DATABASE_URL`: PostgreSQL connection string (for `postgres` adapter)
- `SCYLLA_ENDPOINT`: ScyllaDB Alternator or DynamoDB endpoint URL (for `scylla` / `dynamodb`)
- `PORT`: Server port (default: `8080`)
- `BASE_URL`: Base URL for queue URLs (default: `http://localhost:PORT`)
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: Web console credentials
- `SMQ_DEV`: Set to `1` for live template reload during local development

## Example Usage

### TypeScript (AWS SDK v3)

```typescript
import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from "@aws-sdk/client-sqs";

const sqsClient = new SQSClient({
  region: "us-east-1",
  endpoint: "http://localhost:8080",
  credentials: {
    accessKeyId: "fake",
    secretAccessKey: "fake"
  }
});

await sqsClient.send(new SendMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MessageBody: JSON.stringify({ id: "123", data: "Hello World" })
}));

const response = await sqsClient.send(new ReceiveMessageCommand({
  QueueUrl: "http://localhost:8080/my-queue",
  MaxNumberOfMessages: 10,
  WaitTimeSeconds: 20
}));

for (const message of response.Messages || []) {
  console.log("Received:", message.Body);
  await sqsClient.send(new DeleteMessageCommand({
    QueueUrl: "http://localhost:8080/my-queue",
    ReceiptHandle: message.ReceiptHandle
  }));
}
```

## Dashboard

Access the web dashboard at `http://localhost:8080`.

## Tests

```bash
# Unit + storage contract tests
blood test

# End-to-end AWS SDK v3 suite (memory, sqlite, postgres, scylla, or all)
./scripts/test-e2e.sh all
```
