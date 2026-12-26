import { loadConfig } from "./config.js";

/** Loads the config and describes the server it would start. */
export async function describeServer(configPath) {
  const config = await loadConfig(configPath);
  return { url: `http://${config.host}:${config.port}/`, verbose: config.logLevel === "debug" };
}
