import { auth } from "./auth";
import * as library from "./library";
import * as cloud from "./cloud";
import * as discover from "./discover";
import * as recommend from "./recommend";

export const netease = {
  id: "netease",
  auth,
  library,
  cloud,
  recommend,
  discover,
} as const;
