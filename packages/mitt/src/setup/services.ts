/**
 * What is known of services that don't let in every app that asks: where a
 * person makes one of their own, and what to do there. It is looked at only
 * once a service has refused, so nothing here keeps anyone out.
 */
export interface OwnApp {
  /** Where the service has people make an app. */
  readonly page: string;
  readonly steps: ReadonlyArray<string>;
}

type Service = OwnApp | { readonly closed: string };

const SERVICES: Readonly<Record<string, Service>> = {
  "mcp.slack.com": {
    page: "https://api.slack.com/apps",
    steps: ["Make an app in your workspace.", "Under OAuth & Permissions, turn on PKCE and add the address below as a redirect URL. PKCE can't be turned off again.", "The client ID and secret are under Basic Information."],
  },
  "mcp.asana.com": {
    page: "https://app.asana.com/0/my-apps",
    steps: ["Make an app of the kind MCP app.", "Under OAuth, add the address below as a redirect URL. The client ID and secret are there too.", "Under Manage distribution, choose your workspace."],
  },
  "api.githubcopilot.com": {
    page: "https://github.com/settings/developers",
    steps: ["Make an OAuth app with the address below as its callback URL.", "Make a client secret for it."],
  },
  "mcp.pagerduty.com": {
    page: "https://support.pagerduty.com/main/docs/pagerduty-mcp-server-integration-guide",
    steps: ["Register an OAuth app as PagerDuty's guide says, with the address below as its redirect URL."],
  },
  "googleapis.com": {
    page: "https://console.cloud.google.com/auth/clients",
    steps: ["In a project of yours, turn on both the service's API and its MCP service, and set up the consent screen.", "Make a client of the kind Desktop app, with “Use this client for an AI-powered agent” selected."],
  },
  "mcp.figma.com": { closed: "Figma only lets in apps from its own list, and Mitt isn't on it." },
};

/** What is known of the service at an address, by its host or the end of it. */
export function serviceAt(url: string): Service | undefined {
  const { hostname } = new URL(url);
  return Object.entries(SERVICES).find(([host]) => hostname === host || hostname.endsWith(`.${host}`))?.[1];
}
