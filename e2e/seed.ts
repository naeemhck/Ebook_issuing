import "dotenv/config";
import { disconnectDatabase } from "../server/db/prisma.js";
import { createE2eEnvironment } from "./environment.js";

Object.assign(process.env, createE2eEnvironment());
const { resetE2eData } = await import("./seed-data.js");
await resetE2eData().finally(disconnectDatabase);
