// What the core tells the UI about, pushed over the WebSocket.
import { EventEmitter } from "node:events";
import type { CoreEvent } from "@beera/shared";

export class Events {
  emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  emit(event: CoreEvent) {
    this.emitter.emit("event", event);
  }

  on(fn: (event: CoreEvent) => void) {
    this.emitter.on("event", fn);
    return () => this.emitter.off("event", fn);
  }
}
