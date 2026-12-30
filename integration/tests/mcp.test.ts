import { generateTestQueueName, generateFifoTestQueueName, getQueueUrl } from "../testHelpers";

const BASE_URL = getQueueUrl("").replace(/\/$/, "");
const MCP_URL = `${BASE_URL}/mcp`;
const ADMIN_CREDENTIALS = "test-access-key:test-secret-key";
let accessKeyId = "";
let accessKey = "";

async function consoleSession(): Promise<string> {
  const res = await fetch(`${BASE_URL}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "username=test-access-key&password=test-secret-key",
  });
  return res.headers.get("set-cookie")!.split(";")[0];
}

async function createAccessKey(name: string): Promise<{ accessKeyId: string; secretAccessKey: string }> {
  const res = await fetch(`${BASE_URL}/api/auth/access-keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: await consoleSession() },
    body: JSON.stringify({ name }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as { accessKeyId: string; secretAccessKey: string };
}

async function mcpRaw(
  body: unknown,
  headers: Record<string, string> = { Authorization: `Bearer ${accessKey}` }
): Promise<{ status: number; headers: Headers; text: string; json: any }> {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

async function callTool(name: string, args: Record<string, unknown>, id: string | number = 1) {
  const { status, json } = await mcpRaw({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(status).toBe(200);
  expect(json.jsonrpc).toBe("2.0");
  expect(json.id).toBe(id);
  expect(json.result).toBeDefined();
  const text = json.result.content?.[0]?.text ?? "";
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { isError: Boolean(json.result.isError), text, parsed };
}

describe("MCP Server (POST /mcp)", () => {
  beforeAll(async () => {
    const key = await createAccessKey("mcp-tests");
    accessKeyId = key.accessKeyId;
    accessKey = `${key.accessKeyId}:${key.secretAccessKey}`;
  });

  test("GET /mcp returns 405 Method Not Allowed", async () => {
    const res = await fetch(MCP_URL, { method: "GET" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toContain("POST");
  });

  test("rejects missing or invalid credentials and accepts Bearer and X-API-Key", async () => {
    const noAuth = await mcpRaw({ jsonrpc: "2.0", id: 1, method: "ping" }, {});
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");
    expect(noAuth.json.error.code).toBe(-32001);

    const badAuth = await mcpRaw(
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { Authorization: `Bearer ${accessKeyId}:wrong-secret` }
    );
    expect(badAuth.status).toBe(401);

    const okBearer = await mcpRaw({ jsonrpc: "2.0", id: 7, method: "ping" });
    expect(okBearer.status).toBe(200);
    expect(okBearer.json).toEqual({ jsonrpc: "2.0", id: 7, result: {} });

    const okApiKey = await mcpRaw(
      { jsonrpc: "2.0", id: "str-id", method: "ping" },
      { "X-API-Key": accessKey }
    );
    expect(okApiKey.status).toBe(200);
    expect(okApiKey.json).toEqual({ jsonrpc: "2.0", id: "str-id", result: {} });
  });

  test("handles initialize, notifications/initialized, malformed JSON, and unknown methods", async () => {
    const init = await mcpRaw({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "eval", version: "1.0" } },
    });
    expect(init.status).toBe(200);
    expect(init.json.result.protocolVersion).toBe("2025-03-26");
    expect(init.json.result.serverInfo.name).toBe("simple-message-queue");
    expect(init.json.result.capabilities.tools).toBeDefined();
    expect(init.json.result.capabilities.resources).toBeDefined();

    const notif = await mcpRaw({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(notif.status).toBe(202);

    const badJson = await mcpRaw("{not valid json");
    expect(badJson.status).toBe(400);
    expect(badJson.json.error.code).toBe(-32700);

    const unknown = await mcpRaw({ jsonrpc: "2.0", id: 9, method: "nope/method" });
    expect(unknown.status).toBe(200);
    expect(unknown.json.error.code).toBe(-32601);
  });

  test("tools/list advertises all 10 tools with schemas and annotations", async () => {
    const res = await mcpRaw({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(res.status).toBe(200);
    const tools: any[] = res.json.result.tools;
    const names = tools.map((t) => t.name);
    expect(names).toEqual([
      "list_queues",
      "get_queue",
      "create_queue",
      "delete_queue",
      "purge_queue",
      "send_message",
      "receive_messages",
      "delete_message",
      "peek_messages",
      "redrive_dlq",
    ]);
    for (const t of tools) {
      expect(typeof t.description).toBe("string");
      expect(t.inputSchema?.type).toBe("object");
      expect(t.annotations).toBeDefined();
    }
  });

  test("full agent workflow: create, list, send, peek, receive, delete, FIFO, resources, purge, delete_queue", async () => {
    const stdName = generateTestQueueName("mcp-std");
    const fifoName = generateFifoTestQueueName("mcp-fifo");

    try {
      // Create standard + FIFO queues
      const c1 = await callTool("create_queue", { queue_name: stdName, visibility_timeout: 30 });
      expect(c1.isError).toBe(false);
      expect(c1.parsed.queue_name).toBe(stdName);

      const c2 = await callTool("create_queue", {
        queue_name: fifoName,
        fifo: true,
        content_based_deduplication: true,
      });
      expect(c2.isError).toBe(false);
      expect(c2.parsed.queue_name).toBe(fifoName);

      // list_queues with prefix & get_queue
      const list = await callTool("list_queues", { prefix: stdName });
      expect(list.isError).toBe(false);
      expect(list.parsed.queues.some((q: any) => q.name === stdName)).toBe(true);

      const getQ = await callTool("get_queue", { queue_name: stdName });
      expect(getQ.isError).toBe(false);
      expect(getQ.parsed.name).toBe(stdName);
      expect(getQ.parsed.fifo).toBe(false);
      expect(getQ.parsed.content_based_deduplication).toBe(false);

      const getFifo = await callTool("get_queue", { queue_name: fifoName });
      expect(getFifo.isError).toBe(false);
      expect(getFifo.parsed.fifo).toBe(true);
      expect(getFifo.parsed.content_based_deduplication).toBe(true);

      // Send message to standard queue
      const sent = await callTool("send_message", {
        queue_name: stdName,
        body: JSON.stringify({ task: "resize-image", id: 99 }),
      });
      expect(sent.isError).toBe(false);
      expect(sent.parsed.message_id).toBeTruthy();

      // Peek without consuming
      const peek = await callTool("peek_messages", { queue_name: stdName, limit: 5 });
      expect(peek.isError).toBe(false);
      expect(peek.parsed.count).toBe(1);
      expect(peek.parsed.messages[0].state).toBe("available");

      const resTemplates = await mcpRaw({ jsonrpc: "2.0", id: 19, method: "resources/templates/list" });
      expect(resTemplates.status).toBe(200);
      expect(resTemplates.json.result.resourceTemplates[0].uriTemplate).toBe("smq://queues/{queue_name}");

      // Read MCP resources
      const resList = await mcpRaw({ jsonrpc: "2.0", id: 20, method: "resources/list" });
      expect(resList.status).toBe(200);
      expect(resList.json.result.resources.some((r: any) => r.uri === "smq://queues")).toBe(true);
      expect(resList.json.result.resources.some((r: any) => r.uri === `smq://queues/${stdName}`)).toBe(true);

      const resAll = await mcpRaw({
        jsonrpc: "2.0",
        id: 21,
        method: "resources/read",
        params: { uri: "smq://queues" },
      });
      expect(resAll.status).toBe(200);
      const allData = JSON.parse(resAll.json.result.contents[0].text);
      expect(allData.queues.some((q: any) => q.name === stdName)).toBe(true);

      const resOne = await mcpRaw({
        jsonrpc: "2.0",
        id: 22,
        method: "resources/read",
        params: { uri: `smq://queues/${stdName}` },
      });
      expect(resOne.status).toBe(200);
      const oneData = JSON.parse(resOne.json.result.contents[0].text);
      expect(oneData.queue.name).toBe(stdName);
      expect(oneData.peek.count).toBe(1);

      // Receive + Delete
      const recv = await callTool("receive_messages", { queue_name: stdName, max_messages: 1 });
      expect(recv.isError).toBe(false);
      expect(recv.parsed.count).toBe(1);
      expect(JSON.parse(recv.parsed.messages[0].body)).toEqual({ task: "resize-image", id: 99 });

      const del = await callTool("delete_message", {
        queue_name: stdName,
        receipt_handle: recv.parsed.messages[0].receipt_handle,
      });
      expect(del.isError).toBe(false);
      expect(del.parsed.deleted).toBe(true);

      // FIFO send + purge
      const fSent = await callTool("send_message", {
        queue_name: fifoName,
        body: "fifo-job-1",
        message_group_id: "grp-a",
      });
      expect(fSent.isError).toBe(false);
      expect(fSent.parsed.sequence_number).toBeTruthy();

      const purged = await callTool("purge_queue", { queue_name: fifoName });
      expect(purged.isError).toBe(false);
      const afterPurge = await callTool("peek_messages", { queue_name: fifoName });
      expect(afterPurge.parsed.count).toBe(0);
    } finally {
      await callTool("delete_queue", { queue_name: stdName });
      await callTool("delete_queue", { queue_name: fifoName });
    }
  });

  test("redrive_dlq moves dead-letter messages back to source queue", async () => {
    const dlqName = generateTestQueueName("mcp-dlq");
    const srcName = generateTestQueueName("mcp-src");

    try {
      expect((await callTool("create_queue", { queue_name: dlqName })).isError).toBe(false);
      expect(
        (
          await callTool("create_queue", {
            queue_name: srcName,
            visibility_timeout: 1,
            dead_letter_queue: dlqName,
            max_receive_count: 1,
          })
        ).isError
      ).toBe(false);

      await callTool("send_message", { queue_name: srcName, body: "poison-pill" });

      // First receive succeeds with receiveCount = 1, visibility = 1s
      const r1 = await callTool("receive_messages", { queue_name: srcName, visibility_timeout: 1 });
      expect(r1.parsed.count).toBe(1);

      // Wait for visibility timeout to expire, then receive again -> triggers DLQ move
      await new Promise((r) => setTimeout(r, 1200));
      const r2 = await callTool("receive_messages", { queue_name: srcName });
      expect(r2.parsed.count).toBe(0);

      const dlqPeek = await callTool("peek_messages", { queue_name: dlqName });
      expect(dlqPeek.parsed.count).toBe(1);

      const dlqInfo = await callTool("get_queue", { queue_name: dlqName });
      expect(dlqInfo.isError).toBe(false);
      expect(dlqInfo.parsed.source_queue).toBe(srcName);

      // Redrive via MCP tool
      const redrive = await callTool("redrive_dlq", { dlq_name: dlqName });
      expect(redrive.isError).toBe(false);
      expect(redrive.parsed.redriven).toBe(1);
      expect(redrive.parsed.source_queues).toEqual([srcName]);

      // Message is back in source queue
      const back = await callTool("receive_messages", { queue_name: srcName });
      expect(back.parsed.count).toBe(1);
      expect(back.parsed.messages[0].body).toBe("poison-pill");
    } finally {
      await callTool("delete_queue", { queue_name: srcName });
      await callTool("delete_queue", { queue_name: dlqName });
    }
  });

  test("returns isError on unknown tools, missing args, and missing queues", async () => {
    const unknownTool = await callTool("nonexistent_tool", {});
    expect(unknownTool.isError).toBe(true);

    const missingBody = await callTool("send_message", { queue_name: "any" });
    expect(missingBody.isError).toBe(true);

    const missingQueue = await callTool("get_queue", { queue_name: "definitely-does-not-exist" });
    expect(missingQueue.isError).toBe(true);

    const missingRes = await mcpRaw({
      jsonrpc: "2.0",
      id: 30,
      method: "resources/read",
      params: { uri: "smq://queues/definitely-does-not-exist" },
    });
    expect(missingRes.status).toBe(200);
    expect(missingRes.json.error.code).toBe(-32002);
  });

  test.each([
    ["Authorization", `Bearer ${ADMIN_CREDENTIALS}`],
    ["X-API-Key", ADMIN_CREDENTIALS],
  ])("rejects the admin login sent as %s", async (header, value) => {
    const res = await mcpRaw({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { [header]: value });
    expect(res.status).toBe(401);
    expect(res.json.error.code).toBe(-32001);
  });

  test("rejects a deactivated access key", async () => {
    const key = await createAccessKey("mcp-deactivated");
    const headers = { Authorization: `Bearer ${key.accessKeyId}:${key.secretAccessKey}` };
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await mcpRaw(ping, headers)).status).toBe(200);

    const deactivated = await fetch(`${BASE_URL}/api/auth/access-keys/deactivate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: await consoleSession() },
      body: JSON.stringify({ accessKeyId: key.accessKeyId }),
    });
    expect(deactivated.status).toBe(200);
    expect((await mcpRaw(ping, headers)).status).toBe(401);
  });
});
