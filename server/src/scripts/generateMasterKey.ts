import { randomBytes } from "node:crypto";

console.log(`MASTER_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`);
console.log(`HASH_PEPPER=${randomBytes(32).toString("base64")}`);
