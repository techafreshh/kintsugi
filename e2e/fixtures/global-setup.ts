/**
 * Playwright global setup: starts the isolated E2E stack once, writes the
 * state file read by specs, and returns the teardown callback that stops all
 * processes, closes fakes, and drops the temp database.
 */
import { writeE2eState } from "./state.js";
import { startE2eStack } from "./stack.js";

export default async function globalSetup(): Promise<() => Promise<void>> {
  const stack = await startE2eStack();
  try {
    writeE2eState(stack.state);
    process.env.KINTSUGI_E2E_BASE_URL = stack.state.baseUrl;
  } catch (error) {
    await stack.stop();
    throw error;
  }
  return async () => {
    await stack.stop();
  };
}
