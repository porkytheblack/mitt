import { readFile } from "node:fs";

const DEFAULTS = { host: "127.0.0.1", port: 8080, logLevel: "info" };
const LEVELS = ["debug", "info", "warn", "error"];

/** Reads a JSON config file, fills in the defaults and checks it. Calls back with (error, config). */
export function loadConfig(path, callback) {
  readFile(path, "utf8", (error, text) => {
    if (error) return callback(error);
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (cause) {
      return callback(new Error(`config: ${path} is not valid JSON`, { cause }));
    }
    const config = { ...DEFAULTS, ...raw };
    const problem = validate(config);
    if (problem) return callback(new Error(`config: ${problem}`));
    callback(null, config);
  });
}

/** What is wrong with a config, or undefined when nothing is. */
function validate(config) {
  if (typeof config.host !== "string" || config.host === "") return "host must be a non-empty string";
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) return "port must be an integer from 1 to 65535";
  if (!LEVELS.includes(config.logLevel)) return `logLevel must be one of ${LEVELS.join(", ")}`;
  return undefined;
}
