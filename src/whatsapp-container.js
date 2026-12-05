import { DurableObject } from "cloudflare:workers";

const PORT = 3000;
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;

export class WhatsAppBackend extends DurableObject {
  starting;

  async readRecord(key) {
    return await this.ctx.storage.get(`auth:${key}`) || null;
  }

  async writeRecord(key, encryptedRecord) {
    await this.ctx.storage.put(`auth:${key}`, encryptedRecord);
    if (key === "studio/schedule/enabled") {
      await this.ctx.storage.put("studio:schedule-enabled", true);
    }
  }

  async deleteRecord(key) {
    await this.ctx.storage.delete(`auth:${key}`);
    if (key === "studio/schedule/enabled") {
      await this.ctx.storage.delete("studio:schedule-enabled");
    }
  }

  async hasActiveSchedule() {
    return Boolean(await this.ctx.storage.get("studio:schedule-enabled"));
  }

  async clearAuthRecords() {
    const records = await this.ctx.storage.list({ prefix: "auth:" });
    for (const key of records.keys()) {
      // Logout clears WhatsApp credentials only; retain Studio photos,
      // schedule settings, and encrypted reply templates.
      if (!String(key).startsWith("auth:studio/")) {
        await this.ctx.storage.delete(key);
      }
    }
  }

  async fetch(request) {
    await this.startAndWaitForPort();

    const url = new URL(request.url);
    url.protocol = "http:";
    url.hostname = "container";
    url.port = String(PORT);
    url.pathname = url.pathname.replace(/^\/api\/whatsapp/, "") || "/";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");

    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async startAndWaitForPort() {
    this.starting ??= this.startContainer().finally(() => {
      this.starting = undefined;
    });
    await this.starting;
  }

  async startContainer() {
    const container = this.ctx.container;
    if (!container.running) {
      if (!this.env.WHATSAPP_STORAGE_KEY || !this.env.WHATSAPP_STORAGE_TOKEN) {
        throw new Error("Set WHATSAPP_STORAGE_KEY and WHATSAPP_STORAGE_TOKEN before starting the container.");
      }

      await container.interceptOutboundHttp(
        "nexus.storage",
        this.ctx.exports.WhatsAppStorageGateway({
          props: { containerId: this.ctx.id.toString() }
        })
      );

      container.start({
        image: container.images.base,
        instance: "basic",
        enableInternet: true,
        env: {
          WHATSAPP_STORAGE_TOKEN: this.env.WHATSAPP_STORAGE_TOKEN
        }
      });
    }

    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    const port = container.getTcpPort(PORT);
    let lastError;

    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const response = await port.fetch("http://container/health", {
          signal: AbortSignal.timeout(1500)
        });
        await response.body?.cancel();
        if (response.ok) return;
        lastError = new Error(`Container health returned ${response.status}`);
      } catch (error) {
        lastError = error;
      }
      await scheduler.wait(250);
    }

    throw new Error("WhatsApp backend container did not become ready.", {
      cause: lastError
    });
  }
}
