import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../lib/errors.js";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "not_found", message: "Route not found" } });
}

// Express needs the 4-argument signature to recognise an error handler.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  const e = err as { type?: string; status?: number; code?: number; message?: string };
  if (e?.type === "entity.too.large") {
    res.status(413).json({ error: { code: "too_large", message: "Request body too large" } });
    return;
  }
  if (e?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "bad_json", message: "Malformed JSON" } });
    return;
  }
  if (e?.code === 11000) {
    res.status(409).json({ error: { code: "conflict", message: "That value already exists" } });
    return;
  }
  // Never leak internals to the client.
  console.error("[unhandled]", err);
  res.status(500).json({ error: { code: "internal", message: "Something went wrong" } });
}
