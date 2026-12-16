import { MongoMemoryServer } from "mongodb-memory-server";
import type { TestProject } from "vitest/node";

let mongod: MongoMemoryServer | undefined;

export async function setup(project: TestProject) {
  // Use an existing database if one is given (CI service container), otherwise
  // start an in-memory MongoDB. MONGOMS_SYSTEM_BINARY can point at a local mongod.
  let uri = process.env.MONGO_TEST_URI;
  if (!uri) {
    mongod = await MongoMemoryServer.create();
    uri = mongod.getUri();
  }
  project.provide("mongoUri", uri);
}

export async function teardown() {
  await mongod?.stop();
}

declare module "vitest" {
  export interface ProvidedContext {
    mongoUri: string;
  }
}
