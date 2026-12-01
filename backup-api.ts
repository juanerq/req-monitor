import type { IncomingMessage, ServerResponse } from "node:http";
import { BackupError } from "./backup.js";
import type { DriveLink } from "./backup-drive.js";
import type { BackupService } from "./backup-service.js";

export const MAX_BACKUP_UPLOAD_BYTES = 200 * 1024 * 1024;

export type BackupApiDependencies = {
  service: BackupService;
  link: DriveLink;
  json(response: ServerResponse, status: number, body: unknown): void;
  readJson(request: IncomingMessage): Promise<unknown>;
  /** True only for requests coming from the local dashboard (loopback peer, same origin). */
  isDashboardRequest(request: IncomingMessage): boolean;
  afterRestore(): void;
};

async function readRaw(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new BackupError("corrupt", "El archivo es demasiado grande para ser una copia de seguridad");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

function statusPayload({ service, link }: BackupApiDependencies) {
  const config = service.readConfig();
  const history = service.history();
  return {
    settings: { schedule: config.schedule, retention: config.retention },
    key: { configured: Boolean(config.key), acknowledged: config.keyAcknowledged === true },
    drive: {
      clientId: config.drive?.clientId ?? "",
      secretSaved: Boolean(config.drive?.clientSecret),
      connected: link.connected(),
      link: link.current(),
    },
    history: history.map((entry) => ({ ...entry, downloadable: Boolean(entry.file) })),
    lastSuccess: service.lastSuccess(),
    nextDue: service.nextDue(),
  };
}

/** Handles `/api/backups/*`. Returns false when the request is not a backup route. */
export function createBackupApi(deps: BackupApiDependencies) {
  const { service, link, json } = deps;
  return async (request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> => {
    if (url.pathname !== "/api/backups" && !url.pathname.startsWith("/api/backups/")) return false;
    // Everything here can expose or replace sensitive data, so only the local dashboard may use it.
    if (!deps.isDashboardRequest(request)) {
      json(response, 403, { error: "Las copias de seguridad solo están disponibles desde el tablero local" });
      return true;
    }
    try {
      await route(request, response, url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = error instanceof BackupError || /inválid|debe ser|Guardá|existe|disponible|conectado|confirmarse/.test(message) ? 400 :
        /en curso/.test(message) ? 409 : 500;
      json(response, status, { error: message });
    }
    return true;
  };

  async function route(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const { pathname } = url;
    const method = request.method;
    const body = async <T>(): Promise<T> => (await deps.readJson(request)) as T;
    if (method === "GET" && pathname === "/api/backups") return json(response, 200, statusPayload(deps));
    if (method === "PUT" && pathname === "/api/backups/settings") {
      service.updateSettings(await body());
      return json(response, 200, statusPayload(deps));
    }
    if (method === "PUT" && pathname === "/api/backups/drive-client") {
      const { clientId, clientSecret } = await body<{ clientId?: unknown; clientSecret?: unknown }>();
      if (typeof clientId !== "string" || !/^[\w.-]{10,200}$/.test(clientId.trim())) throw new Error("ID de cliente de Google inválido");
      const config = service.readConfig();
      const secret = typeof clientSecret === "string" && clientSecret.trim() ? clientSecret.trim() : config.drive?.clientSecret;
      if (!secret || secret.length > 200) throw new Error("Secreto de cliente de Google inválido");
      const changed = config.drive?.clientId !== clientId.trim() || config.drive?.clientSecret !== secret;
      link.cancel();
      service.writeConfig({ ...config, drive: changed ? { clientId: clientId.trim(), clientSecret: secret } : config.drive });
      return json(response, 200, statusPayload(deps));
    }
    if (method === "POST" && pathname === "/api/backups/drive/connect") {
      await link.start();
      return json(response, 200, statusPayload(deps));
    }
    if (method === "POST" && pathname === "/api/backups/drive/disconnect") {
      link.disconnect();
      return json(response, 200, statusPayload(deps));
    }
    if (method === "POST" && pathname === "/api/backups/run") {
      const entry = await service.run("manual");
      return json(response, entry.status === "error" ? 500 : 200, { error: entry.error, entry, ...statusPayload(deps) });
    }
    if (method === "POST" && pathname === "/api/backups/key/reveal") return json(response, 200, { key: service.key() });
    if (method === "POST" && pathname === "/api/backups/key/acknowledge") {
      service.acknowledgeKey();
      return json(response, 200, statusPayload(deps));
    }
    if (method === "POST" && pathname === "/api/backups/upload") {
      const key = request.headers["x-backup-key"];
      const entry = await service.importFile(await readRaw(request, MAX_BACKUP_UPLOAD_BYTES), Array.isArray(key) ? key[0] : key);
      return json(response, 200, { entry, ...statusPayload(deps) });
    }
    const target = /^\/api\/backups\/([\w-]+)\/(download|inspect|restore)$/.exec(pathname);
    if (target) {
      const [, id, action] = target;
      if (method === "GET" && action === "download") {
        const { name, data } = service.download(id);
        response.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": data.length,
          "Content-Disposition": `attachment; filename="${name}"`,
          "Cache-Control": "no-store",
        });
        response.end(data);
        return;
      }
      if (method === "POST" && action === "inspect") {
        const { key } = await body<{ key?: unknown }>();
        const manifest = service.inspect(id, key);
        return json(response, 200, { createdAt: manifest.createdAt, appVersion: manifest.appVersion,
          formatVersion: manifest.formatVersion, files: manifest.files.length });
      }
      if (method === "POST" && action === "restore") {
        const { key, confirm } = await body<{ key?: unknown; confirm?: unknown }>();
        if (confirm !== true) throw new Error("La restauración debe confirmarse");
        const result = await service.restore(id, key);
        deps.afterRestore();
        return json(response, 200, { restored: result.restored.id, preventive: result.preventive, ...statusPayload(deps) });
      }
    }
    json(response, 404, { error: "Ruta de copias de seguridad inexistente" });
  }
}
