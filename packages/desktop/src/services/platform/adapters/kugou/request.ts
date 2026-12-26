import { createDataRequest } from "@/services/platform/shared/request";

export const { call: kugouCall, api: kugou } = createDataRequest("kugou");
