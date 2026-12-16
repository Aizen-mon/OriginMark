import { describe, expect, it } from "vitest";
import { friendlyMessage, NETWORK_ERROR } from "./http";

describe("friendlyMessage", () => {
  it("keeps the server's own explanation", () => {
    expect(friendlyMessage(400, "Batch number: must be at least 2 characters", "bad_request")).toBe(
      "Batch number: must be at least 2 characters",
    );
    expect(friendlyMessage(502, "We couldn't send a text right now.", "sms_failed")).toBe("We couldn't send a text right now.");
  });
  it("rewrites generic failures for people", () => {
    expect(friendlyMessage(500, "Something went wrong", "internal")).toMatch(/on our side/);
    expect(friendlyMessage(503, undefined, undefined)).toMatch(/on our side/);
    expect(friendlyMessage(429, "Too many requests, try again in a minute", "rate_limited")).toMatch(/Wait a minute/);
    expect(friendlyMessage(404, "Route not found", "not_found")).toMatch(/couldn't find/);
    expect(friendlyMessage(404, "Workspace not found", "not_found")).toBe("Workspace not found");
    expect(NETWORK_ERROR).toMatch(/internet connection/);
  });
});
