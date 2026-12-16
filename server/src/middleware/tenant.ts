import type { NextFunction, Request, Response } from "express";
import { Types } from "mongoose";
import { Brand, Membership, type BrandDoc, type Role } from "../db/models.js";
import { forbidden, notFound } from "../lib/errors.js";

declare module "express-serve-static-core" {
  interface Request {
    brand?: BrandDoc;
    role?: Role;
  }
}

const rank: Record<Role, number> = { viewer: 0, admin: 1, owner: 2 };

/**
 * Tenant isolation: resolves :brandId and confirms the signed-in user is a member
 * with at least `minRole`. Route handlers then scope every query with
 * `brandScope(req)`, so one brand can never read another brand's data.
 * Non-members get 404 (not 403) so workspace IDs can't be probed.
 */
export function requireMembership(minRole: Role = "viewer") {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const raw = req.params.brandId;
      const brandId = typeof raw === "string" ? raw : "";
      if (!Types.ObjectId.isValid(brandId)) throw notFound("Workspace");
      const membership = await Membership.findOne({ brandId, userId: req.userId }).lean();
      if (!membership) throw notFound("Workspace");
      if (rank[membership.role as Role] < rank[minRole]) throw forbidden("Your role can't do this");
      const brand = await Brand.findById(brandId).lean<BrandDoc>();
      if (!brand) throw notFound("Workspace");
      req.brand = brand;
      req.role = membership.role as Role;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function brandScope(req: Request): { brandId: Types.ObjectId } {
  if (!req.brand) throw new Error("brandScope used outside requireMembership");
  return { brandId: req.brand._id };
}
