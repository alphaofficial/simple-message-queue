import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait, Network } from "testcontainers";

export default async () => {
  const externalUrl = process.env.SMQ_TEST_URL;
  if (externalUrl) {
    const parsed = new URL(externalUrl);
    const port = parsed.port ? parseInt(parsed.port, 10) : (parsed.protocol === "https:" ? 443 : 80);
    console.log(`Using external SMQ server at ${externalUrl}`);
    (global as any).__CONTAINERS__ = {
      external: true,
      smqHost: parsed.hostname,
      smqPort: port,
    };
    return;
  }

  console.log("Starting integration test containers...");

  try {
    const network = await new Network().start();

    console.log("Starting PostgreSQL container...");
    const pgContainer = await new PostgreSqlContainer("postgres:17")
      .withDatabase("simplemessagequeue_test")
      .withUsername("test_user")
      .withPassword("test_password")
      .withNetwork(network)
      .withNetworkAliases("postgres")
      .start();

    console.log(`PostgreSQL started on port ${pgContainer.getMappedPort(5432)}`);

    console.log("Building Simple Message Queue container...");
    const smq = await GenericContainer
      .fromDockerfile("../", "Dockerfile")
      .build();

    console.log("Starting Simple Message Queue container...");

    const pgConnectionUrl = `postgres://test_user:test_password@postgres:5432/simplemessagequeue_test?sslmode=disable`;
    const smqInstance = await smq
      .withEnvironment({
        STORAGE_ADAPTER: "postgres",
        DATABASE_URL: pgConnectionUrl,
        PORT: "8080",
        ADMIN_USERNAME: "test-access-key",
        ADMIN_PASSWORD: "test-secret-key"
      })
      .withExposedPorts(8080)
      .withNetwork(network)
      .withWaitStrategy(Wait.forListeningPorts())
      .start();

    await new Promise(resolve => setTimeout(resolve, 3000));

    const smqPort = smqInstance.getMappedPort(8080);
    console.log(`Simple Message Queue started on port ${smqPort}`);

    (global as any).__CONTAINERS__ = {
      postgres: pgContainer,
      smq: smqInstance,
      smqPort: smqPort,
      smqHost: smqInstance.getHost(),
      network: network
    };
  } catch (error) {
    console.error("Failed to start containers:", error);
    throw error;
  }
};
