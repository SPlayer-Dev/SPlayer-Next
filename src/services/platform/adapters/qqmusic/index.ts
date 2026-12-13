import type { PlatformAdapter } from "../../types";
import { auth } from "./auth";

export const qqmusic = {
  id: "qqmusic",
  auth,
} satisfies PlatformAdapter;
