import {
  ChangeMessageVisibilityCommand,
  DeleteMessageCommand,
  ListQueueTagsCommand,
  SetQueueAttributesCommand,
  TagQueueCommand,
  UntagQueueCommand,
  SendMessageBatchCommand,
  CreateQueueCommand,
  DeleteQueueCommand,
  GetQueueAttributesCommand,
  ListDeadLetterSourceQueuesCommand,
  ListQueuesCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  StartMessageMoveTaskCommand,
  SQSClient,
} from "@aws-sdk/client-sqs";
import { createSQSClient, generateFifoTestQueueName, generateTestQueueName, getQueueUrl, cleanupQueue } from "../testHelpers";

const BASE_URL = getQueueUrl("").replace(/\/$/, "");

describe("AWS SQS Parity & Observability", () => {
  let sqs: SQSClient;
  const createdUrls: string[] = [];

  beforeEach(() => {
    sqs = createSQSClient();
  });

  afterEach(async () => {
    while (createdUrls.length) {
      const url = createdUrls.pop()!;
      await cleanupQueue(sqs, url);
    }
  });

  test("ListDeadLetterSourceQueues and StartMessageMoveTask redrive DLQ via AWS SDK", async () => {
    const dlqName = generateTestQueueName("parity-dlq");
    const srcName = generateTestQueueName("parity-src");

    const { QueueUrl: dlqUrl } = await sqs.send(new CreateQueueCommand({ QueueName: dlqName }));
    createdUrls.push(dlqUrl!);
    const dlqAttrs = await sqs.send(
      new GetQueueAttributesCommand({ QueueUrl: dlqUrl, AttributeNames: ["QueueArn"] })
    );
    const dlqArn = dlqAttrs.Attributes!.QueueArn!;

    const { QueueUrl: srcUrl } = await sqs.send(
      new CreateQueueCommand({
        QueueName: srcName,
        Attributes: {
          VisibilityTimeout: "1",
          RedrivePolicy: JSON.stringify({ deadLetterTargetArn: dlqArn, maxReceiveCount: 1 }),
        },
      })
    );
    createdUrls.push(srcUrl!);

    const sources = await sqs.send(new ListDeadLetterSourceQueuesCommand({ QueueUrl: dlqUrl }));
    expect(sources.queueUrls).toContain(srcUrl);

    await sqs.send(new SendMessageCommand({ QueueUrl: srcUrl, MessageBody: "dlq-sdk-payload" }));
    const r1 = await sqs.send(
      new ReceiveMessageCommand({ QueueUrl: srcUrl, VisibilityTimeout: 1, WaitTimeSeconds: 0 })
    );
    expect(r1.Messages?.length).toBe(1);

    await new Promise((r) => setTimeout(r, 1200));
    const r2 = await sqs.send(new ReceiveMessageCommand({ QueueUrl: srcUrl, WaitTimeSeconds: 0 }));
    expect(r2.Messages ?? []).toHaveLength(0);

    // Redrive using official AWS SQS StartMessageMoveTask
    const move = await sqs.send(new StartMessageMoveTaskCommand({ SourceArn: dlqArn }));
    expect(move.TaskHandle).toBeTruthy();

    const r3 = await sqs.send(new ReceiveMessageCommand({ QueueUrl: srcUrl, WaitTimeSeconds: 0 }));
    expect(r3.Messages?.length).toBe(1);
    expect(r3.Messages![0].Body).toBe("dlq-sdk-payload");
  });

  test("ListQueues supports MaxResults and NextToken pagination", async () => {
    const prefix = `page-${Date.now()}`;
    for (let i = 0; i < 3; i++) {
      const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: `${prefix}-q${i}` }));
      createdUrls.push(QueueUrl!);
    }

    const p1 = await sqs.send(new ListQueuesCommand({ QueueNamePrefix: prefix, MaxResults: 2 }));
    expect(p1.QueueUrls?.length).toBe(2);
    expect(p1.NextToken).toBeTruthy();

    const p2 = await sqs.send(
      new ListQueuesCommand({ QueueNamePrefix: prefix, MaxResults: 2, NextToken: p1.NextToken })
    );
    expect(p2.QueueUrls?.length).toBe(1);
    expect(p2.NextToken).toBeUndefined();
  });

  test("enforces MaximumMessageSize on SendMessage", async () => {
    const qName = generateTestQueueName("maxsize");
    const { QueueUrl } = await sqs.send(
      new CreateQueueCommand({
        QueueName: qName,
        Attributes: { MaximumMessageSize: "1024" },
      })
    );
    createdUrls.push(QueueUrl!);

    // 1024 bytes succeeds
    await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "a".repeat(1024) }));

    // 1025 bytes fails with InvalidParameterValue
    await expect(
      sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "a".repeat(1025) }))
    ).rejects.toThrow(/MaximumMessageSize/);
  });

  test("ApproximateFirstReceiveTimestamp records actual first receive and stays stable on retry", async () => {
    const qName = generateTestQueueName("first-recv");
    const { QueueUrl } = await sqs.send(
      new CreateQueueCommand({ QueueName: qName, Attributes: { VisibilityTimeout: "1" } })
    );
    createdUrls.push(QueueUrl!);

    await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "ts-test" }));
    await new Promise((r) => setTimeout(r, 150));

    const r1 = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl,
        AttributeNames: ["All"],
        VisibilityTimeout: 1,
        WaitTimeSeconds: 0,
      })
    );
    const m1 = r1.Messages![0];
    const sentTs = Number(m1.Attributes!.SentTimestamp);
    const firstTs1 = Number(m1.Attributes!.ApproximateFirstReceiveTimestamp);
    expect(firstTs1).toBeGreaterThan(sentTs);

    await new Promise((r) => setTimeout(r, 1200));
    const r2 = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl,
        AttributeNames: ["All"],
        WaitTimeSeconds: 0,
      })
    );
    const firstTs2 = Number(r2.Messages![0].Attributes!.ApproximateFirstReceiveTimestamp);
    expect(firstTs2).toBe(firstTs1);
    expect(r2.Messages![0].Attributes!.ApproximateReceiveCount).toBe("2");
  });

  test("GET /metrics returns Prometheus metrics with queue depths", async () => {
    const qName = generateTestQueueName("prom");
    const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: qName }));
    createdUrls.push(QueueUrl!);
    await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: "metric-msg" }));

    const res = await fetch(`${BASE_URL}/metrics`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("smq_up 1");
    expect(text).toContain("smq_queues_total ");
    expect(text).toContain(`smq_messages_available{queue="${qName}"} 1`);
  });

  async function createQueue(name: string, attributes: Record<string, string> = {}): Promise<string> {
    const { QueueUrl } = await sqs.send(new CreateQueueCommand({ QueueName: name, Attributes: attributes }));
    createdUrls.push(QueueUrl!);
    return QueueUrl!;
  }

  const redrivePolicyTo = (dlqName: string) =>
    JSON.stringify({ deadLetterTargetArn: `arn:aws:sqs:us-east-1:123456789012:${dlqName}`, maxReceiveCount: 1 });

  async function receiveOne(url: string, visibility = 30) {
    const { Messages } = await sqs.send(
      new ReceiveMessageCommand({
        QueueUrl: url,
        VisibilityTimeout: visibility,
        WaitTimeSeconds: 0,
        MessageSystemAttributeNames: ["All"],
      })
    );
    return Messages?.[0];
  }

  test("dead-lettered messages keep their MessageId and redrive to the queue they came from", async () => {
    const dlqName = generateTestQueueName("shared-dlq");
    const dlqUrl = await createQueue(dlqName);
    const sources: { name: string; url: string; messageId: string }[] = [];
    for (const label of ["shared-a", "shared-b"]) {
      const name = generateTestQueueName(label);
      const url = await createQueue(name, { RedrivePolicy: redrivePolicyTo(dlqName) });
      const sent = await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: label }));
      expect((await receiveOne(url, 0))?.Body).toBe(label);
      expect(await receiveOne(url)).toBeUndefined();
      sources.push({ name, url, messageId: sent.MessageId! });
    }

    const dead = [await receiveOne(dlqUrl, 0), await receiveOne(dlqUrl, 30), await receiveOne(dlqUrl, 0)].filter(Boolean);
    for (const source of sources) {
      const match = dead.find((m) => m!.MessageId === source.messageId);
      expect(match?.Attributes?.DeadLetterQueueSourceArn).toBe(`arn:aws:sqs:us-east-1:123456789012:${source.name}`);
    }

    await sqs.send(
      new StartMessageMoveTaskCommand({ SourceArn: `arn:aws:sqs:us-east-1:123456789012:${dlqName}` })
    );
    expect((await receiveOne(sources[0].url))?.Body).toBe("shared-a");
    const redriven = await receiveOne(sources[1].url);
    expect(redriven?.Body).toBe("shared-b");
    expect(redriven?.MessageId).not.toBe(sources[1].messageId);
    expect(redriven?.Attributes?.DeadLetterQueueSourceArn).toBeUndefined();
  });

  test("StartMessageMoveTask rejects a destination that does not exist and keeps the messages", async () => {
    const dlqName = generateTestQueueName("bad-dest-dlq");
    const dlqUrl = await createQueue(dlqName);
    await sqs.send(new SendMessageCommand({ QueueUrl: dlqUrl, MessageBody: "stay" }));
    await expect(
      sqs.send(
        new StartMessageMoveTaskCommand({
          SourceArn: `arn:aws:sqs:us-east-1:123456789012:${dlqName}`,
          DestinationArn: "arn:aws:sqs:us-east-1:123456789012:does-not-exist",
        })
      )
    ).rejects.toMatchObject({ name: "ResourceNotFoundException" });
    expect((await receiveOne(dlqUrl))?.Body).toBe("stay");
  });

  test("keeps delivering past maxReceiveCount while the DLQ does not exist", async () => {
    const url = await createQueue(generateTestQueueName("missing-dlq"), {
      RedrivePolicy: redrivePolicyTo("never-created-dlq"),
    });
    await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "survivor" }));
    for (const count of ["1", "2", "3"]) {
      const message = await receiveOne(url, 0);
      expect(message?.Body).toBe("survivor");
      expect(message?.Attributes?.ApproximateReceiveCount).toBe(count);
    }
  });

  test("GetQueueAttributes reports the enforced MaximumMessageSize", async () => {
    const readLimit = async (url: string) =>
      (await sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["MaximumMessageSize"] })))
        .Attributes!.MaximumMessageSize;
    expect(await readLimit(await createQueue(generateTestQueueName("size-default")))).toBe("1048576");
    expect(await readLimit(await createQueue(generateTestQueueName("size-set"), { MaximumMessageSize: "2048" }))).toBe("2048");
  });

  test("FIFO queues delay by queue setting and reject per-message DelaySeconds", async () => {
    const url = await createQueue(generateFifoTestQueueName("fifo-delay"), {
      FifoQueue: "true",
      DelaySeconds: "1",
      ContentBasedDeduplication: "true",
    });
    await expect(
      sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "x", MessageGroupId: "g", DelaySeconds: 5 }))
    ).rejects.toMatchObject({ name: "InvalidParameterValue" });

    const batch = await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: url,
        Entries: [
          { Id: "delayed", MessageBody: "bad", MessageGroupId: "g", DelaySeconds: 5 },
          { Id: "plain", MessageBody: "good", MessageGroupId: "g" },
        ],
      })
    );
    expect(batch.Failed?.map((f) => f.Id)).toEqual(["delayed"]);
    expect(batch.Successful?.map((s) => s.Id)).toEqual(["plain"]);

    expect(await receiveOne(url)).toBeUndefined();
    await new Promise((r) => setTimeout(r, 1200));
    expect((await receiveOne(url))?.Body).toBe("good");
  });

  test("rejects requests signed outside the 15 minute window", async () => {
    const clientWithClockOffset = (minutes: number) =>
      new SQSClient({
        endpoint: BASE_URL,
        region: "us-east-1",
        credentials: { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" },
        systemClockOffset: minutes * 60_000,
        maxAttempts: 1,
      });
    for (const minutes of [-16, 16]) {
      await expect(clientWithClockOffset(minutes).send(new ListQueuesCommand({}))).rejects.toMatchObject({
        name: "SignatureDoesNotMatch",
      });
    }
    await expect(clientWithClockOffset(-10).send(new ListQueuesCommand({}))).resolves.toBeDefined();
  });

  test("rejects a signed request whose body was swapped after signing", async () => {
    const swapper = createSQSClient();
    swapper.middlewareStack.add(
      (next) => async (args) => {
        const request = args.request as { body: string; headers: Record<string, string> };
        const body = JSON.stringify({ QueueNamePrefix: "swapped" });
        request.headers["content-length"] = String(body.length);
        request.body = body;
        return next(args);
      },
      { step: "finalizeRequest", priority: "low", name: "swapBody" }
    );
    await expect(swapper.send(new ListQueuesCommand({ QueueNamePrefix: "original" }))).rejects.toMatchObject({
      name: "SignatureDoesNotMatch",
    });
  });

  test("rejects message text and queue attributes SQS does not allow", async () => {
    const url = await createQueue(generateTestQueueName("invalid-input"));
    await expect(
      sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "nul\u0000" }))
    ).rejects.toMatchObject({ name: "InvalidMessageContents" });
    await expect(
      sqs.send(new CreateQueueCommand({ QueueName: generateTestQueueName("bad-attr"), Attributes: { VisibilityTimeout: "3000000000" } }))
    ).rejects.toMatchObject({ name: "InvalidAttributeValue" });
  });

  test("dead-letters when RedrivePolicy gives maxReceiveCount as a string", async () => {
    const dlqName = generateTestQueueName("string-count-dlq");
    const dlqUrl = await createQueue(dlqName);
    const url = await createQueue(generateTestQueueName("string-count"), {
      RedrivePolicy: JSON.stringify({
        deadLetterTargetArn: `arn:aws:sqs:us-east-1:123456789012:${dlqName}`,
        maxReceiveCount: "1",
      }),
    });
    await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "poison" }));
    expect((await receiveOne(url, 0))?.Body).toBe("poison");
    expect(await receiveOne(url)).toBeUndefined();
    expect((await receiveOne(dlqUrl))?.Body).toBe("poison");
  });

  test("content-based deduplication ignores message attributes", async () => {
    const url = await createQueue(generateFifoTestQueueName("body-dedup"), {
      FifoQueue: "true",
      ContentBasedDeduplication: "true",
    });
    const send = (trace: string) =>
      sqs.send(
        new SendMessageCommand({
          QueueUrl: url,
          MessageBody: "same body",
          MessageGroupId: "g",
          MessageAttributes: { trace: { DataType: "String", StringValue: trace } },
        })
      );
    const first = await send("one");
    const second = await send("two");
    expect(second.MessageId).toBe(first.MessageId);
  });

  test("standard queues accept MessageGroupId without ordering or locking the group", async () => {
    const url = await createQueue(generateTestQueueName("tenants"));
    await sqs.send(
      new SendMessageBatchCommand({
        QueueUrl: url,
        Entries: ["a", "b", "c"].map((id) => ({ Id: id, MessageBody: id, MessageGroupId: "tenant-1" })),
      })
    );
    const bodies: (string | undefined)[] = [];
    for (let i = 0; i < 3; i++) {
      const message = await receiveOne(url);
      expect(message?.Attributes?.MessageGroupId).toBe("tenant-1");
      bodies.push(message?.Body);
    }
    expect(bodies.sort()).toEqual(["a", "b", "c"]);
  });

  test("an empty RedrivePolicy detaches the DLQ", async () => {
    const dlqName = generateTestQueueName("detached-dlq");
    await createQueue(dlqName);
    const url = await createQueue(generateTestQueueName("detach"), { RedrivePolicy: redrivePolicyTo(dlqName) });
    await sqs.send(new SetQueueAttributesCommand({ QueueUrl: url, Attributes: { RedrivePolicy: "" } }));
    const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["All"] }));
    expect(Attributes!.RedrivePolicy).toBeUndefined();
    await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "stays" }));
    expect((await receiveOne(url, 0))?.Body).toBe("stays");
    expect((await receiveOne(url, 0))?.Body).toBe("stays");
  });

  test("CreateQueue returns the existing queue only when attributes match", async () => {
    const name = generateTestQueueName("recreate");
    const url = await createQueue(name, { VisibilityTimeout: "45" });
    const again = (Attributes: Record<string, string>) => sqs.send(new CreateQueueCommand({ QueueName: name, Attributes }));
    expect((await again({ VisibilityTimeout: "45" })).QueueUrl).toBe(url);
    expect((await again({})).QueueUrl).toBe(url);
    await expect(again({ VisibilityTimeout: "46" })).rejects.toMatchObject({ name: "QueueNameExists" });
  });

  test("rejects out-of-range receives and malformed batches", async () => {
    const url = await createQueue(generateTestQueueName("strict"));
    for (const params of [{ MaxNumberOfMessages: 11 }, { MaxNumberOfMessages: 0 }, { WaitTimeSeconds: 21 }, { VisibilityTimeout: 43201 }, { VisibilityTimeout: 4294967296 }]) {
      await expect(sqs.send(new ReceiveMessageCommand({ QueueUrl: url, ...params }))).rejects.toMatchObject({
        name: "InvalidParameterValue",
      });
    }
    const batch = (ids: string[]) =>
      sqs.send(new SendMessageBatchCommand({ QueueUrl: url, Entries: ids.map((Id) => ({ Id, MessageBody: "x" })) }));
    await expect(batch(["same", "same"])).rejects.toMatchObject({ name: "BatchEntryIdsNotDistinct" });
    await expect(batch(["not ok"])).rejects.toMatchObject({ name: "InvalidBatchEntryId" });
    expect(await receiveOne(url)).toBeUndefined();
  });

  test("message attributes count toward the size limit", async () => {
    const url = await createQueue(generateTestQueueName("attr-size"), { MaximumMessageSize: "1024" });
    const send = (length: number) =>
      sqs.send(
        new SendMessageCommand({
          QueueUrl: url,
          MessageBody: "a".repeat(1000),
          MessageAttributes: { k: { DataType: "String", StringValue: "v".repeat(length) } },
        })
      );
    await expect(send(17)).resolves.toBeDefined();
    await expect(send(18)).rejects.toThrow(/MaximumMessageSize/);
  });

  test("message operations report missing queues and messages that are not in flight", async () => {
    const url = await createQueue(generateTestQueueName("in-flight"));
    await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: "x" }));
    const message = await receiveOne(url, 0);
    await expect(
      sqs.send(new ChangeMessageVisibilityCommand({ QueueUrl: url, ReceiptHandle: message!.ReceiptHandle!, VisibilityTimeout: 10 }))
    ).rejects.toMatchObject({ name: "MessageNotInflight" });
    await expect(
      sqs.send(new DeleteMessageCommand({ QueueUrl: getQueueUrl("no-such-queue"), ReceiptHandle: "x" }))
    ).rejects.toMatchObject({ name: "QueueDoesNotExist" });
  });

  test("queue tags can be set on create, added, overwritten, listed and removed", async () => {
    const { QueueUrl } = await sqs.send(
      new CreateQueueCommand({ QueueName: generateTestQueueName("tags"), tags: { team: "payments", env: "dev" } })
    );
    createdUrls.push(QueueUrl!);
    const list = async () => (await sqs.send(new ListQueueTagsCommand({ QueueUrl }))).Tags;
    expect(await list()).toEqual({ team: "payments", env: "dev" });
    await sqs.send(new TagQueueCommand({ QueueUrl, Tags: { env: "prod", owner: "" } }));
    await sqs.send(new UntagQueueCommand({ QueueUrl, TagKeys: ["team", "unknown"] }));
    expect(await list()).toEqual({ env: "prod", owner: "" });
    await expect(sqs.send(new TagQueueCommand({ QueueUrl, Tags: { "aws:x": "1" } }))).rejects.toMatchObject({
      name: "InvalidParameterValue",
    });
  });

  describe("with many consumers at once", () => {
    async function sendAll(url: string, bodies: { body: string; group?: string }[]) {
      for (let i = 0; i < bodies.length; i += 10) {
        await sqs.send(
          new SendMessageBatchCommand({
            QueueUrl: url,
            Entries: bodies.slice(i, i + 10).map(({ body, group }, j) => ({
              Id: `e${j}`,
              MessageBody: body,
              ...(group ? { MessageGroupId: group, MessageDeduplicationId: body } : {}),
            })),
          })
        );
      }
    }

    test("each standard message goes to exactly one consumer", async () => {
      const url = await createQueue(generateTestQueueName("race"));
      const bodies = Array.from({ length: 100 }, (_, i) => `m${i}`);
      await sendAll(url, bodies.map((body) => ({ body })));
      const received: string[] = [];
      const consumer = async () => {
        while (received.length < bodies.length) {
          const { Messages = [] } = await sqs.send(
            new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, VisibilityTimeout: 300, WaitTimeSeconds: 0 })
          );
          received.push(...Messages.map((m) => m.Body!));
        }
      };
      await Promise.all(Array.from({ length: 8 }, consumer));
      expect(received.sort()).toEqual([...bodies].sort());
    }, 30000);

    test("a FIFO group is never held by two consumers and stays in order", async () => {
      const url = await createQueue(generateFifoTestQueueName("group-race"), { FifoQueue: "true" });
      const groups = ["a", "b", "c", "d"];
      const total = groups.length * 10;
      await sendAll(
        url,
        Array.from({ length: total }, (_, i) => ({ body: `${groups[i % 4]}-${Math.floor(i / 4)}`, group: groups[i % 4] }))
      );
      const holders = new Map<string, number>();
      const delivered: string[] = [];
      const consumer = async (id: number) => {
        while (delivered.length < total) {
          const { Messages = [] } = await sqs.send(
            new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 3, VisibilityTimeout: 300, WaitTimeSeconds: 0 })
          );
          const held = new Set(Messages.map((m) => m.Body!.split("-")[0]));
          for (const group of held) {
            expect(holders.has(group)).toBe(false);
            holders.set(group, id);
          }
          delivered.push(...Messages.map((m) => m.Body!));
          await new Promise((r) => setTimeout(r, 5));
          for (const group of held) holders.delete(group);
          for (const m of Messages) {
            await sqs.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: m.ReceiptHandle! }));
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, (_, id) => consumer(id)));
      for (const group of groups) {
        const order = delivered.filter((b) => b.startsWith(group)).map((b) => Number(b.split("-")[1]));
        expect(order).toEqual(Array.from({ length: 10 }, (_, i) => i));
      }
    }, 30000);
  });
});
