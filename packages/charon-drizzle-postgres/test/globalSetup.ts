import { connect } from 'node:net';

/**
 * Fails the run fast when the test Postgres is unreachable, with the command that brings it up -
 * instead of every suite failing on its first query (and long before this, the suites used to
 * skip silently, which measured the skip as coverage).
 */
export default function setup(): Promise<void> {
  const url = new URL(
    process.env.KERES_CHARON_CONFORMANCE_PG_URL ??
      `postgres://keres_test:keres_test@127.0.0.1:${process.env.KERES_TEST_DB_PORT ?? '45432'}/keres_charon_test`,
  );
  return new Promise((resolve, reject) => {
    const socket = connect(Number(url.port || 5432), url.hostname);
    socket.setTimeout(3_000);
    const fail = (cause: string) =>
      reject(
        new Error(
          `The Postgres test database at ${url.host} is unreachable (${cause}). ` +
            'Bring it up with `bun run test:charon-db` or ' +
            '`docker compose -f apps/api/docker-compose.test.yml up -d postgres-test`.',
        ),
      );
    socket.once('connect', () => {
      socket.destroy();
      resolve();
    });
    socket.once('error', (error) => fail(error.message));
    socket.once('timeout', () => {
      socket.destroy();
      fail('timed out');
    });
  });
}
