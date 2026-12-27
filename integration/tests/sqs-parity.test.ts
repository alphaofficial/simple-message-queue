import {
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
import { createSQSClient, generateTestQueueName, getQueueUrl, cleanupQueue } from "../testHelpers";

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
});
