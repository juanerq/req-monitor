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

  async user(request: IncomingMessage): Promise<string | null> {
    const token = this.token(request);
    const session = this.sessions.session(token);
    if (!session) return null;
    if (session.accountVersion && session.accountVersion === await this.accounts.accountVersion(session.username)) {
      // The token could have been revoked while checking the current account record.
      return this.sessions.user(token);
    }
    this.sessions.revoke(token);
    return null;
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
      const account = await this.accounts.authenticate(value, password);
      if (!account) {
        this.nextLoginAt = Date.now() + 250;
        return { status: 401 };
      }
      const token = this.sessions.issue(account.username, Date.now(), account.accountVersion);
      this.sessions.revoke(this.token(request));
      response.setHeader("Set-Cookie", `${COOKIE}=${token}; ${COOKIE_ATTRIBUTES}`);
      return { status: 200, username: account.username };
    } finally {
      this.loginInProgress--;
    }
  }

  logout(request: IncomingMessage, response: ServerResponse): void {
    this.sessions.revoke(this.token(request));
    response.setHeader("Set-Cookie", `${COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0`);
  }
}
