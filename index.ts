import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk";
import { oleapPlugin } from "./src/channel";
import { setOleapRuntime } from "./src/runtime";
import type { OleapPluginModule } from "./src/types";

const plugin: OleapPluginModule = {
  id: "openclaw-channel-oleap",
  name: "Oleap Channel",
  description: "Oleap messaging channel via WebSocket or HTTP polling",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi): void {
    setOleapRuntime(api.runtime);
    api.registerChannel({ plugin: oleapPlugin });
  },
};

export default plugin;
