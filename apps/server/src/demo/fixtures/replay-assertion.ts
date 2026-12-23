/**
 * Shared demo replay assertion builder (issue #493): keeps the verified and
 * patched replay fixtures aligned on the single assertion shape.
 */
import type { DemoFixtureReplay } from "../types.js";

type Assertion = DemoFixtureReplay["assertions"][number];

export function assertion(
  name: string,
  passed: boolean,
  message: string,
): Assertion {
  return { name, type: name, passed, message };
}
