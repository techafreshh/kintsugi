import type React from "react";
import { SignupPage } from "@/features/auth";

/** Route `/register`: alias composition of the auth feature's signup screen. */
export default function Page(): React.ReactElement {
  return <SignupPage />;
}
