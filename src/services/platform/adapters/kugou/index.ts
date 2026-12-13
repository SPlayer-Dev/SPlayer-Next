import type { PlatformAdapter } from "../../types";
import { auth } from "./auth";

export const kugou = {
  id: "kugou",
  auth,
} satisfies PlatformAdapter;
