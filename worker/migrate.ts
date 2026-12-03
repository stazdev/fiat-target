import "./env";
import { readFile } from "node:fs/promises";
import { db } from "../lib/db";

const pool = db();
try {
  await pool.query(await readFile(new URL("../db/schema.sql", import.meta.url), "utf8"));
  console.log("Fiat Targets database is ready.");
} finally {
  await pool.end();
}
