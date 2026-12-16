import type { Request } from "express";
import type { z } from "zod";
import { badRequest } from "../lib/errors.js";

/** "batchNumber" -> "Batch number", "reward.loyaltyPoints" -> "Loyalty points". */
function fieldLabel(path: PropertyKey[]): string {
  const last = [...path].reverse().find((p) => typeof p === "string") as string | undefined;
  if (!last) return "Input";
  const words = last.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Issue = z.core.$ZodIssue;

/** Zod's default messages are written for developers; rewrite them for people. */
function plainMessage(issue: Issue): string {
  const isDefault = /^(Invalid|Too (small|big)|Expected|Required)/.test(issue.message);
  if (!isDefault) return issue.message;
  switch (issue.code) {
    case "too_small":
      if (issue.origin === "string") return Number(issue.minimum) <= 1 ? "is required" : `must be at least ${issue.minimum} characters`;
      if (issue.origin === "number") return `must be at least ${issue.minimum}`;
      if (issue.origin === "array") return `needs at least ${issue.minimum} item${Number(issue.minimum) === 1 ? "" : "s"}`;
      break;
    case "too_big":
      if (issue.origin === "string") return `must be at most ${issue.maximum} characters`;
      if (issue.origin === "number") return `must be at most ${Number(issue.maximum).toLocaleString("en-US")}`;
      if (issue.origin === "array") return `can have at most ${issue.maximum} items`;
      break;
    case "invalid_format":
      if (issue.format === "email") return "enter a valid email address";
      if (issue.format === "url") return "enter a full link starting with https://";
      return "isn't in the right format";
    case "invalid_type":
      return issue.input === undefined ? "is required" : `should be a ${issue.expected}`;
    case "invalid_value":
      return "isn't one of the allowed options";
  }
  return "isn't valid";
}

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw badRequest(first ? `${fieldLabel(first.path)}: ${plainMessage(first)}` : "Some of the details aren't valid");
  }
  return result.data;
}

export const body = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.body);
export const query = <T extends z.ZodType>(req: Request, schema: T) => parse(schema, req.query);
