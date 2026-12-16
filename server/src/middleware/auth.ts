import type { NextFunction, Request, RequestHandler, Response } from "express";
import { clerkMiddleware, getAuth } from "@clerk/express";
import { HttpError } from "../lib/errors.js";

/**
 * Auth is injected so tests can run without Clerk. In production the Clerk
 * provider verifies the session JWT on every request.
 */
export interface AuthProvider {
  middleware: RequestHandler;
  getUserId(req: Request): string | null;
}

export function clerkAuthProvider(publishableKey?: string, secretKey?: string): AuthProvider {
  return {
    middleware: clerkMiddleware({ publishableKey, secretKey }),
    getUserId: (req) => getAuth(req).userId ?? null,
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
    if (!userId) return next(new HttpError(401, "Sign in required", "unauthenticated"));
    req.userId = userId;
    next();
  };
}
