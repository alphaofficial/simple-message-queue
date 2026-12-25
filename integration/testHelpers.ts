import { SQSClient } from "@aws-sdk/client-sqs";

interface TestContainers {
  external?: boolean;
  postgres?: any;
  smq?: any;
  smqPort: number;
  smqHost: string;
}

declare global {
  var __CONTAINERS__: TestContainers;
}

function getEndpointParts(): { host: string; port: number } {
  if (process.env.SMQ_TEST_URL) {
    const parsed = new URL(process.env.SMQ_TEST_URL);
    return {
      host: parsed.hostname,
      port: parsed.port ? parseInt(parsed.port, 10) : (parsed.protocol === "https:" ? 443 : 80),
    };
  }
  const containers = global.__CONTAINERS__;
  if (!containers || !containers.smqPort) {
    throw new Error("Test containers not initialized. Set SMQ_TEST_URL or run jestGlobalSetup.");
  }
  return { host: containers.smqHost, port: containers.smqPort };
}

export function createSQSClient(): SQSClient {
  const { host, port } = getEndpointParts();
  return new SQSClient({
    endpoint: `http://${host}:${port}`,
    region: "us-east-1",
    credentials: {
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key"
    }
  });
}

export function getQueueUrl(queueName: string): string {
  const { host, port } = getEndpointParts();
  return `http://${host}:${port}/${queueName}`;
}

export function generateTestQueueName(testName: string): string {
  return `test-${testName.replace(/[^a-zA-Z0-9-_]/g, "-")}-${Date.now()}`;
}

export function generateFifoTestQueueName(testName: string): string {
  return `${generateTestQueueName(testName)}.fifo`;
}

export async function cleanupQueue(sqsClient: SQSClient, queueUrl: string): Promise<void> {
  try {
    const { DeleteQueueCommand } = await import("@aws-sdk/client-sqs");
    await sqsClient.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
  } catch (error) {
    console.warn(`Failed to cleanup queue ${queueUrl}:`, error);
  }
}

export async function purgeQueue(sqsClient: SQSClient, queueUrl: string): Promise<void> {
  try {
    const { ReceiveMessageCommand, DeleteMessageCommand } = await import("@aws-sdk/client-sqs");
    let messagesDeleted = 0;
    while (messagesDeleted < 100) {
      const result = await sqsClient.send(new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 10,
        VisibilityTimeout: 1,
        WaitTimeSeconds: 1
      }));
      if (!result.Messages || result.Messages.length === 0) break;
      for (const message of result.Messages) {
        if (message.ReceiptHandle) {
          await sqsClient.send(new DeleteMessageCommand({
            QueueUrl: queueUrl,
            ReceiptHandle: message.ReceiptHandle
          }));
          messagesDeleted++;
        }
      }
    }
  } catch (error) {
    console.warn(`Failed to purge queue ${queueUrl}:`, error);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
