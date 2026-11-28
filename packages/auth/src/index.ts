import jwt from "jsonwebtoken";
import { HttpError } from "@skillpass/shared";

export type Role =
  | "CENTRE_USER"
  | "DISTRICT_OFFICER"
  | "QUALITY_OFFICER"
  | "STATE_OFFICER"
  | "CANDIDATE"
  | "PARTNER";

export type AuthUser = {
  sub: string;
  email: string;
  name: string;
  roles: Role[];
  centreId?: string;
  districtId?: string;
  candidateId?: string;
  partnerId?: string;
};

export function signToken(user: AuthUser, secret = process.env.JWT_SECRET ?? "dev", expiresIn: string | number = "12h") {
  return jwt.sign(user, secret, {
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
    audience: "skillpass",
    issuer: "skillpass-identity",
  });
}

export function verifyToken(token: string, secret = process.env.JWT_SECRET ?? "dev"): AuthUser {
  try {
    return jwt.verify(token, secret, {
      audience: "skillpass",
      issuer: "skillpass-identity",
    }) as AuthUser;
  } catch {
    throw new HttpError(401, "Unauthorized", { code: "UNAUTHORIZED" });
  }
}

export function requireAuth(req: { headers: Record<string, string | string[] | undefined>; user?: AuthUser }) {
  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (!value?.startsWith("Bearer ")) {
    throw new HttpError(401, "Unauthorized", { code: "UNAUTHORIZED" });
  }
  const user = verifyToken(value.slice(7));
  req.user = user;
  return user;
}

export function requireRoles(user: AuthUser, ...roles: Role[]) {
  if (!roles.some((r) => user.roles.includes(r))) {
    throw new HttpError(403, "Forbidden", { code: "FORBIDDEN" });
  }
}

export function authMiddleware(req: any, _res: any, next: (err?: unknown) => void) {
  try {
    requireAuth(req);
    next();
  } catch (err) {
    next(err);
  }
}

export function optionalAuth(req: any, _res: any, next: (err?: unknown) => void) {
  try {
    const header = req.headers.authorization;
    const value = Array.isArray(header) ? header[0] : header;
    if (value?.startsWith("Bearer ")) {
      req.user = verifyToken(value.slice(7));
    }
    next();
  } catch {
    next();
  }
}
