import type { IncomingMessage, ServerResponse } from "node:http";
import { AppAccounts, AppSessions } from "./app-accounts.js";

const COOKIE = "__Host-req-monitor";
const COOKIE_ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Strict";

export class AppAccess {
  private readonly sessions = new AppSessions();
  private loginInProgress = 0;
  private nextLoginAt = 0;

  constructor(readonly accounts: AppAccounts, readonly origin: string) {}

  private token(request: IncomingMessage): string | undefined {
    const values = (request.headers.cookie ?? "").split(";").map((part) => part.trim())
      .filter((part) => part.startsWith(`${COOKIE}=`));
    return values.length === 1 ? values[0].slice(COOKIE.length + 1) : undefined;
  }

  user(request: IncomingMessage): string | null {
    return this.sessions.user(this.token(request));
  }

  allows(request: IncomingMessage): boolean {
    return request.method === "GET" || request.headers.origin === this.origin;
  }

  async login(
    request: IncomingMessage,
    response: ServerResponse,
    body: unknown,
  ): Promise<{ status: number; username?: string }> {
    // Limit the global password hashing cost independently of proxy-provided IP headers.
    if (this.loginInProgress >= 2 || Date.now() < this.nextLoginAt) return { status: 429 };
    const { username: value, password } = (body ?? {}) as { username?: unknown; password?: unknown };
    this.loginInProgress++;
    try {
      const username = await this.accounts.verify(value, password);
      if (!username) {
        this.nextLoginAt = Date.now() + 250;
        return { status: 401 };
      }
      const token = this.sessions.issue(username);
      this.sessions.revoke(this.token(request));
      response.setHeader("Set-Cookie", `${COOKIE}=${token}; ${COOKIE_ATTRIBUTES}`);
      return { status: 200, username };
    } finally {
      this.loginInProgress--;
    }
  }

  logout(request: IncomingMessage, response: ServerResponse): void {
    this.sessions.revoke(this.token(request));
    response.setHeader("Set-Cookie", `${COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`);
  }
}
