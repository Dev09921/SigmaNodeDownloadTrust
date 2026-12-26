import { defineConfig } from "@okxweb3/onchainos-devkit-runtime";
import { agent, service } from "./binding.ts";
export default defineConfig({
  services: {
    downloadtrust: {
      agentId: agent,
      serviceId: service,
      entry: "./service/downloadtrust/handler.ts",
      protocol: "downloadtrust",
    },
  },
});
