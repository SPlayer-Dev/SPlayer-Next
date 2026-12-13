import type { PlatformAdapter } from "../../types";
import { auth } from "./auth";

export const netease = {
  id: "netease",
  auth,
} satisfies PlatformAdapter;
