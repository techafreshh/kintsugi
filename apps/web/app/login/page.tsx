import type React from "react";
import { LoginPage } from "@/features/auth";

/** Route `/login`: thin composition of the auth feature's login screen. */
export default function Page(): React.ReactElement {
  return <LoginPage />;
}
