/**
 * Idempotent, non-destructive migration script from Supabase PostgreSQL REST API to MongoDB.
 *
 * Usage:
 *   Dry run (reads Supabase and reports counts without writing to MongoDB):
 *     SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... MONGODB_URI=... npx tsx scripts/migrate-supabase-to-mongodb.ts --dry-run
 *
 *   Live migration:
 *     SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... MONGODB_URI=... npx tsx scripts/migrate-supabase-to-mongodb.ts
 *
 * Never modifies or deletes any records in Supabase.
 */
import { MongoClient } from "mongodb";

const COLLECTIONS = [
  "profiles",
  "accounts",
  "categories",
  "people",
  "transactions",
  "borrowings",
  "lendings",
  "debts",
  "debt_payments",
  "recurring_payments",
  "budgets",
  "savings_goals",
  "savings_contributions",
  "reminders",
] as const;

function getRequiredEnv(name: string): string {
  const val = (process.env[name] ?? "").trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

async function fetchSupabaseTable(
  supabaseUrl: string,
  serviceKey: string,
  table: string,
): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  const pageSize = 1000;
  let offset = 0;

  while (true) {
    const url = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/${table}?select=*&limit=${pageSize}&offset=${offset}`;
    const res = await fetch(url, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    });
    if (!res.ok) {
      throw new Error(`Supabase REST read failed for ${table}: HTTP ${res.status}`);
    }
    const batch = (await res.json()) as Array<Record<string, unknown>>;
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const supabaseUrl = getRequiredEnv("SUPABASE_URL");
  const serviceKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  const mongodbUri = getRequiredEnv("MONGODB_URI");
  const dbName = (process.env["MONGODB_DB_NAME"] ?? "").trim() || "inanout";

  console.log(
    `[migrate] Starting ${dryRun ? "DRY RUN" : "LIVE"} migration to database "${dbName}"...`,
  );

  const client = new MongoClient(mongodbUri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();

  try {
    const db = client.db(dbName);

    for (const table of COLLECTIONS) {
      const rows = await fetchSupabaseTable(supabaseUrl, serviceKey, table);
      console.log(`[migrate] ${table}: ${rows.length} row(s) found in Supabase`);

      if (dryRun || rows.length === 0) continue;

      if (table === "profiles") {
        // Ensure corresponding Better Auth user records exist for each migrated profile.
        const userOps = rows
          .filter(
            (r) => typeof r["id"] === "string" && typeof r["email"] === "string" && r["email"],
          )
          .map((r) => ({
            updateOne: {
              filter: { email: String(r["email"]).toLowerCase() },
              update: {
                $setOnInsert: {
                  _id: String(r["id"]),
                  id: String(r["id"]),
                  email: String(r["email"]).toLowerCase(),
                  name: (r["full_name"] as string | null) ?? String(r["email"]).split("@")[0],
                  emailVerified: false,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
              },
              upsert: true,
            },
          }));
        if (userOps.length > 0) {
          await db.collection("user").bulkWrite(userOps as never[], { ordered: false });
        }
      }

      const ops = rows.map((row) => {
        const { id, user_id, ...rest } = row;
        const userId = String(table === "profiles" ? id : user_id);
        const docId = String(id);
        const extra: Record<string, unknown> = {};
        if (table === "categories" && typeof rest["name"] === "string") {
          extra["nameLower"] = rest["name"].toLowerCase();
        }
        if (table === "people" && typeof rest["name"] === "string") {
          extra["nameLower"] = rest["name"].toLowerCase();
        }
        if (table === "budgets" && typeof rest["category"] === "string") {
          extra["categoryLower"] = rest["category"].toLowerCase();
        }
        return {
          updateOne: {
            filter: { _id: docId },
            update: {
              $setOnInsert: {
                _id: docId,
                userId,
                ...rest,
                ...extra,
              },
            },
            upsert: true,
          },
        };
      });

      const res = await db.collection(table).bulkWrite(ops as never[], { ordered: false });
      console.log(
        `[migrate] ${table}: upserted ${res.upsertedCount} new record(s) (${rows.length - res.upsertedCount} already present)`,
      );
    }

    console.log(`[migrate] ${dryRun ? "Dry run" : "Migration"} complete.`);
  } finally {
    await client.close();
  }
}

main().catch((err) => {
  console.error("[migrate] Error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
