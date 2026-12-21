import type React from "react";
import { SignupPage } from "@/features/auth";

/** Route `/signup`: thin composition of the auth feature's signup screen. */
export default function Page(): React.ReactElement {
  return <SignupPage />;
}
