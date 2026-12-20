import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const MONGODB_URI = process.env.MONGODB_URI;
const BACKUP_DIR = path.resolve(__dirname, "..", process.env.BACKUP_DIR || "backups");
const RETAIN_DAYS = Number.parseInt(process.env.BACKUP_RETAIN_DAYS || "30", 10) || 30;

const pruneOldBackups = () => {
  const cutoff = Date.now() - RETAIN_DAYS * 24 * 60 * 60 * 1000;
  let pruned = 0;

  for (const file of fs.readdirSync(BACKUP_DIR)) {
    if (!file.startsWith("backup-") || !file.endsWith(".json.gz")) continue;
    const filePath = path.join(BACKUP_DIR, file);
    if (fs.statSync(filePath).mtimeMs < cutoff) {
      fs.unlinkSync(filePath);
      pruned += 1;
    }
  }
  return pruned;
};

const run = async () => {
  if (!MONGODB_URI) {
    throw new Error("MONGODB_URI is not set");
  }

  await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  // EJSON preserves ObjectId / Date / Decimal128 types through JSON.
  const { EJSON } = mongoose.mongo.BSON;

  const collectionNames = (await db.listCollections().toArray())
    .map((info) => info.name)
    .filter((name) => !name.startsWith("system."))
    .sort();

  const data = {
    version: 1,
    createdAt: new Date().toISOString(),
    database: db.databaseName,
    collections: {},
  };

  let totalDocuments = 0;
  for (const name of collectionNames) {
    const documents = await db.collection(name).find({}).toArray();
    data.collections[name] = documents;
    totalDocuments += documents.length;
  }

  const payload = zlib.gzipSync(Buffer.from(EJSON.stringify(data, { relaxed: false }), "utf8"));

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = path.join(BACKUP_DIR, `backup-${stamp}.json.gz`);
  fs.writeFileSync(filename, payload);

  const pruned = pruneOldBackups();

  console.log(
    `Backup written: ${filename} (${collectionNames.length} collections, ` +
      `${totalDocuments} documents, ${(payload.length / 1024).toFixed(1)} KB)`
  );
  if (pruned > 0) {
    console.log(`Pruned ${pruned} backup(s) older than ${RETAIN_DAYS} days`);
  }

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error(`Backup failed: ${error.message}`);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
