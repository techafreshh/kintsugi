/** Public barrel for the read-only public demo feature (issue #109). */
export { DemoPage } from "./demo-page";
export { fetchDemoDetail, fetchDemoOverview, DEMO_API_PATH, demoDetailApiPath } from "./client";
export { parseDemoDetailPayload, parseDemoOverviewPayload } from "./parse";
export type {
  DemoDetail,
  DemoFailureListItem,
  DemoLoadErrorKind,
  DemoOverview,
  DemoTenant,
  FetchDemoDetailResult,
  FetchDemoOverviewResult,
} from "./types";
