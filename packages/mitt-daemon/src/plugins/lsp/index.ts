import { resolve } from "node:path";
import type { DaemonPlugin, Workspace } from "../../plugin.js";
import { DEFAULT_DIAGNOSTICS_WAIT_MS, DEFAULT_IDLE_MS, resolveServers, type LspPluginOptions } from "./config.js";
import { diagnosticsParams, statusParams, stopParams } from "./params.js";
import { LspService } from "./service.js";

export type { LspPluginOptions, LspServerConfig } from "./config.js";
export type { DiagnosticsParams } from "./params.js";
export type { RunningServer } from "./pool.js";
export type { CheckResult, FileErrors } from "./service.js";

/**
 * Language servers for the app's projects. When the agent changes files, each
 * server that handles them (and that the person allowed for the project)
 * checks them, and the errors come back as notes for the model.
 * Servers start on first use, one per server and workspace root, and stop
 * after sitting idle.
 *
 * Methods: `diagnostics({ instanceId, root, projectRoot?, files })` checks
 * files on request; `status({ root? })` lists running servers;
 * `stop({ root })` stops a root's servers. Events: `lsp.started` and
 * `lsp.stopped`, with `{ name, root }`.
 */
export function lspPlugin(options: LspPluginOptions = {}): DaemonPlugin {
  let service: LspService | undefined;
  const running = (): LspService => {
    if (!service) throw new Error("the lsp plugin is not started");
    return service;
  };

  return {
    name: "lsp",

    async start(context) {
      // Programs are looked up once: one installed while the daemon runs is found when it restarts.
      const servers = await resolveServers(options.servers ?? [], context.log);
      service = new LspService(servers, context, {
        idleMs: options.idleMs ?? DEFAULT_IDLE_MS,
        diagnosticsWaitMs: options.diagnosticsWaitMs ?? DEFAULT_DIAGNOSTICS_WAIT_MS,
      });
    },

    async stop() {
      const stopping = service;
      service = undefined;
      await stopping?.stop();
    },

    async trustItems(workspace) {
      return running().trustItems(normalized(workspace));
    },

    async onFilesChanged(change) {
      // The language servers run here, and see only what is here.
      if (change.workspace.elsewhere) return [];
      const files = change.files.map((file) => resolve(file));
      const { notes } = await running().check(normalized(change.workspace), files, change.signal);
      return notes;
    },

    // Async, so bad params reject the call's promise rather than throw where it's made.
    methods: {
      diagnostics: async (params, call) => {
        const { files, ...target } = diagnosticsParams(params);
        return running().check(target, files, call.signal);
      },
      status: async (params) => running().status(statusParams(params).root),
      stop: async (params) => running().stopRoot(stopParams(params).root),
    },
  };
}

function normalized(workspace: Workspace): Workspace {
  return { ...workspace, projectRoot: resolve(workspace.projectRoot), root: resolve(workspace.root) };
}
