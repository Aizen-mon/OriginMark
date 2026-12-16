import type { NextFunction, Request, RequestHandler, Response } from "express";
import { clerkMiddleware, createClerkClient, getAuth } from "@clerk/express";
import { HttpError } from "../lib/errors.js";

/**
 * Auth is injected so tests can run without Clerk. In production the Clerk
 * provider verifies the session JWT on every request.
 */
export interface AuthProvider {
  middleware: RequestHandler;
  getUserId(req: Request): string | null;
  /** The user's verified email addresses, lowercased. Used to match invites. */
  getVerifiedEmails(userId: string): Promise<string[]>;
}

/**
 * clockSkewInMs widens the window Clerk allows between the token's timestamps
 * and this server's clock. Clerk's default is 5 seconds, which turns a laptop
 * whose clock drifted by a minute into a silent "Sign in required".
 */
export function clerkAuthProvider(
  publishableKey?: string,
  secretKey?: string,
  clockSkewInMs = 60_000,
): AuthProvider {
  const clerk = createClerkClient({ publishableKey, secretKey });
  return {
    middleware: clerkMiddleware({ publishableKey, secretKey, clockSkewInMs }),
    getUserId: (req) => getAuth(req).userId ?? null,
    async getVerifiedEmails(userId) {
      const user = await clerk.users.getUser(userId);
      return user.emailAddresses.filter((e) => e.verification?.status === "verified").map((e) => e.emailAddress.toLowerCase());
    },
  };
}

declare module "express-serve-static-core" {
  interface Request {
    userId?: string;
  }
}

export function requireUser(auth: AuthProvider): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const userId = auth.getUserId(req);
    if (!userId) {
      const sentToken = Boolean(req.headers.authorization);
      const message = sentToken
        ? "Your session could not be verified. Sign in again, and check that your computer's date and time are set automatically."
        : "Sign in required";
      return next(new HttpError(401, message, "unauthenticated"));
    }
    req.userId = userId;
    next();
  };
}
