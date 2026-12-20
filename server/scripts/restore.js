import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const args = process.argv.slice(2);
const wipe = args.includes("--wipe");
const backupFile = args.find((arg) => !arg.startsWith("--"));

const run = async () => {
  if (!backupFile) {
    console.error("Usage: node scripts/restore.js <backup-file.json.gz> [--wipe]");
    console.error("  --wipe  delete existing documents in each backed-up collection first");
    process.exit(1);
  }
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not set");
  }

  const filePath = path.resolve(process.cwd(), backupFile);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Backup file not found: ${filePath}`);
  }

  const { EJSON } = mongoose.mongo.BSON;
  const raw = zlib.gunzipSync(fs.readFileSync(filePath)).toString("utf8");
  const data = EJSON.parse(raw, { relaxed: false });

  if (!data?.collections || typeof data.collections !== "object") {
    throw new Error("Invalid backup file: missing collections");
  }

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;

  console.log(
    `Restoring backup from ${data.createdAt || "unknown date"} into database "${db.databaseName}"` +
      (wipe ? " (wipe enabled)" : "")
  );

  let totalRestored = 0;
  for (const [name, documents] of Object.entries(data.collections)) {
    if (!Array.isArray(documents)) continue;
    const collection = db.collection(name);

    if (wipe) {
      await collection.deleteMany({});
    }

    if (documents.length === 0) {
      console.log(`  ${name}: 0 documents`);
      continue;
    }

    const operations = documents.map((document) => ({
      replaceOne: {
        filter: { _id: document._id },
        replacement: document,
        upsert: true,
      },
    }));

    const result = await collection.bulkWrite(operations, { ordered: false });
    const affected = (result.upsertedCount || 0) + (result.modifiedCount || 0) + (result.matchedCount || 0);
    totalRestored += documents.length;
    console.log(`  ${name}: ${documents.length} documents (${affected} operations applied)`);
  }

  console.log(`Restore complete: ${totalRestored} documents processed.`);
  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(`Restore failed: ${error.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
