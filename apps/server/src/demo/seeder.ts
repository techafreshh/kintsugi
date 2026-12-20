/**
 * Demo seeder use case (issue #109): composes the fixed fixture with an
 * injected seed repository. Framework- and SQL-free; idempotency lives in the
 * repository's upsert path while the seeder stays a single deterministic call.
 */
import { buildDemoFixture } from "./fixture.js";
import type {
  DemoSeedSummary,
  DemoSeeder,
  DemoSeederOptions,
} from "./types.js";

export function createDemoSeeder(options: DemoSeederOptions): DemoSeeder {
  const { repository } = options;
  const buildFixture = options.fixture ?? buildDemoFixture;
  return {
    async run(): Promise<DemoSeedSummary> {
      return repository.seed(buildFixture());
    },
  };
}
