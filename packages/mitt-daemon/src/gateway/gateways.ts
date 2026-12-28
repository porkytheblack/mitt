import type { Process } from "../computer/index.js";
import { openGateway, type Gateway, type GatewayOptions } from "./gateway.js";

export interface GatewaysOptions extends GatewayOptions {
  /** Starts the far end of a gateway in a machine. */
  start(id: string): Promise<Process>;
}

/** The gateways of many machines: one each, for as long as it is awake. */
export class Gateways {
  private readonly open = new Map<string, Promise<Gateway>>();

  constructor(private readonly options: GatewaysOptions) {}

  /** Makes sure that a machine has its gateway: one that was lost is opened again. */
  async ensure(id: string): Promise<void> {
    await (this.open.get(id) ?? this.begin(id));
  }

  /** Closes a machine's gateway, if it has one. */
  async close(id: string): Promise<void> {
    const opening = this.open.get(id);
    this.open.delete(id);
    await opening?.then((gateway) => gateway.close(), () => undefined);
  }

  private begin(id: string): Promise<Gateway> {
    const opening = this.options.start(id).then((inside) => openGateway(inside, this.options));
    this.open.set(id, opening);
    const forget = () => {
      if (this.open.get(id) === opening) this.open.delete(id);
    };
    opening.then((gateway) => gateway.lost).then(forget, forget);
    return opening;
  }
}
