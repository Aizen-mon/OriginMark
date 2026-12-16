import type { Request } from "express";
import type { z } from "zod";
import { badRequest } from "../lib/errors.js";

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw badRequest(first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input");
  }
  return result.data;
}

export const body = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.body);
export const query = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.query);
