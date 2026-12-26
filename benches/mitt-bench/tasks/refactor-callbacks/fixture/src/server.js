import { loadConfig } from "./config.js";

/** Loads the config and describes the server it would start. Calls back with (error, description). */
export function describeServer(configPath, callback) {
  loadConfig(configPath, (error, config) => {
    if (error) return callback(error);
    callback(null, { url: `http://${config.host}:${config.port}/`, verbose: config.logLevel === "debug" });
  });
}
