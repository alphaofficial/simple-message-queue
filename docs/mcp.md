# MCP Server

Simple Message Queue includes a built-in Streamable HTTP [Model Context Protocol](https://modelcontextprotocol.io/) server at `POST /mcp`. Agents connect directly over HTTP/HTTPS with an Access Key — no local proxy or sidecar required.

## 1. Create an Access Key

Open the web console → **Access Keys** → **Create Key**. Pass the pair as `Authorization: Bearer <access_key_id>:<secret_access_key>` (or `X-API-Key`). MCP accepts active Access Keys only; the admin login is for the web console and the SQS API.

## 2. Connect Your Client

### Claude Code

```bash
claude mcp add --transport http smq http://localhost:8080/mcp \
  --header "Authorization: Bearer YOUR_KEY_ID:YOUR_SECRET"
```

### Cursor / Windsurf (`.cursor/mcp.json`)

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

### VS Code (`.vscode/mcp.json`)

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

## 3. Starter Prompts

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

## 4. Agent Rules (`CLAUDE.md` / Cursor Rules)

```markdown
- Use the `simple-message-queue` MCP server to inspect queues and debug messages.
- Prefer `peek_messages` over `receive_messages` when investigating failures so messages stay visible to live workers.
- Always confirm before calling `purge_queue` or `delete_queue`.
```

## 5. Tools & Resources

| Tool | Purpose | Mode |
|---|---|---|
| `list_queues` | List queues and live counts (available, in-flight, delayed) | Read-only |
| `get_queue` | Inspect queue attributes, URL, DLQ link, and depth | Read-only |
| `peek_messages` | Inspect messages without locking or consuming them | Read-only |
| `create_queue` | Create a standard or `.fifo` queue (with optional DLQ) | Write |
| `send_message` | Publish a message (delay, FIFO group/dedup supported) | Write |
| `receive_messages` | Poll and lock up to 10 messages (returns `receipt_handle`) | Write |
| `delete_message` | Acknowledge and delete a received message | Destructive |
| `redrive_dlq` | Move dead-letter messages back to the queue each one came from | Write |
| `purge_queue` | Empty all messages from a queue | Destructive |
| `delete_queue` | Permanently delete a queue, its linked DLQ, and all messages in both | Destructive |

Read-only resources:
- `smq://queues` — all queues and live message depths
- `smq://queues/{name}` — queue attributes, depth, and up to 50 peeked messages
