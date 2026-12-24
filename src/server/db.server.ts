import "@tanstack/react-start/server-only";
import { MongoClient, type Db } from "mongodb";
import { getServerEnv } from "./env.server";

export const DEFAULT_EXPENSE_CATEGORIES = [
  "Food",
  "Travel",
  "Shopping",
  "Bills",
  "Entertainment",
  "Education",
  "Health",
  "Subscriptions",
  "Rent",
  "Utilities",
  "Other",
] as const;

export const DEFAULT_INCOME_CATEGORIES = ["Salary", "Freelance", "Business", "Other"] as const;

export const DEFAULT_REMINDER_TYPES = [
  "emi",
  "loan_payment",
  "borrowed_repayment",
  "lending_collection",
  "recurring_bills",
  "salary_date",
  "budget_warnings",
  "savings_goals",
] as const;

interface CachedMongoState {
  clientPromise: Promise<MongoClient> | null;
  indexesPromise: Promise<void> | null;
  uri: string | null;
}

const globalForMongo = globalThis as typeof globalThis & {
  __inanoutMongo?: CachedMongoState;
};

const mongoState: CachedMongoState =
  globalForMongo.__inanoutMongo ??
  (globalForMongo.__inanoutMongo = {
    clientPromise: null,
    indexesPromise: null,
    uri: null,
  });

export async function getMongoConnection(): Promise<{ client: MongoClient; db: Db }> {
  const { mongodbUri, mongodbDbName } = getServerEnv();

  if (!mongoState.clientPromise || mongoState.uri !== mongodbUri) {
    const client = new MongoClient(mongodbUri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 5_000,
      connectTimeoutMS: 5_000,
      socketTimeoutMS: 30_000,
    });
    mongoState.uri = mongodbUri;
    mongoState.indexesPromise = null;
    mongoState.clientPromise = client.connect().catch((err) => {
      mongoState.clientPromise = null;
      mongoState.indexesPromise = null;
      throw err;
    });
  }

  const client = await mongoState.clientPromise;
  const db = client.db(mongodbDbName);

  if (!mongoState.indexesPromise) {
    mongoState.indexesPromise = ensureDatabaseIndexes(db).catch((err) => {
      mongoState.indexesPromise = null;
      console.error(
        "[mongodb] Failed to initialize indexes:",
        err instanceof Error ? err.message : "unknown error",
      );
    });
  }
  await mongoState.indexesPromise;

  return { client, db };
}

export async function getDb(): Promise<Db> {
  const { db } = await getMongoConnection();
  return db;
}

export async function ensureDatabaseIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection("profiles").createIndex({ userId: 1 }, { unique: true }),
    db.collection("accounts").createIndex({ userId: 1, created_at: 1 }),
    db.collection("categories").createIndex({ userId: 1, kind: 1, nameLower: 1 }, { unique: true }),
    db.collection("people").createIndex({ userId: 1, nameLower: 1 }),
    db.collection("transactions").createIndex({ userId: 1, date: -1, created_at: -1 }),
    db.collection("transactions").createIndex({ userId: 1, type: 1, date: -1 }),
    db.collection("borrowings").createIndex({ userId: 1, date: -1 }),
    db.collection("lendings").createIndex({ userId: 1, date: -1 }),
    db.collection("debts").createIndex({ userId: 1, created_at: -1 }),
    db.collection("debt_payments").createIndex({ userId: 1, debt_id: 1 }),
    db.collection("recurring_payments").createIndex({ userId: 1, next_due_date: 1 }),
    db
      .collection("budgets")
      .createIndex({ userId: 1, month: 1, categoryLower: 1 }, { unique: true }),
    db.collection("savings_goals").createIndex({ userId: 1, created_at: -1 }),
    db.collection("savings_contributions").createIndex({ userId: 1, goal_id: 1 }),
    db.collection("reminders").createIndex({ userId: 1, type: 1 }, { unique: true }),
    db.collection("rate_limits").createIndex({ key: 1 }, { unique: true }),
    db.collection("rate_limits").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
}

export async function seedUserDefaults(
  db: Db,
  user: { userId: string; email?: string | null; fullName?: string | null },
): Promise<void> {
  const now = new Date().toISOString();

  await db.collection("profiles").updateOne(
    { userId: user.userId },
    {
      $setOnInsert: {
        _id: user.userId,
        userId: user.userId,
        full_name: user.fullName ?? null,
        email: user.email ?? null,
        currency: "INR",
        monthly_savings_target: 0,
        salary_amount: 0,
        salary_day: null,
        salary_last_posted: null,
        daily_limit: null,
        daily_plan_lookback: 90,
        salary_account_id: null,
        payment_methods: null,
        category_limits: {},
        created_at: now,
        updated_at: now,
      },
    },
    { upsert: true },
  );

  const existingAccounts = await db
    .collection("accounts")
    .countDocuments({ userId: user.userId }, { limit: 1 });
  if (existingAccounts === 0) {
    await db.collection("accounts").insertOne({
      _id: crypto.randomUUID(),
      userId: user.userId,
      name: "Cash",
      type: "cash",
      opening_balance: 0,
      created_at: now,
      updated_at: now,
    } as never);
  }

  const existingCategories = await db
    .collection("categories")
    .countDocuments({ userId: user.userId }, { limit: 1 });
  if (existingCategories === 0) {
    const categoryOps = [
      ...DEFAULT_EXPENSE_CATEGORIES.map((name) => ({
        updateOne: {
          filter: { userId: user.userId, kind: "expense", nameLower: name.toLowerCase() },
          update: {
            $setOnInsert: {
              _id: crypto.randomUUID(),
              userId: user.userId,
              name,
              nameLower: name.toLowerCase(),
              kind: "expense",
              color: null,
              created_at: now,
            },
          },
          upsert: true,
        },
      })),
      ...DEFAULT_INCOME_CATEGORIES.map((name) => ({
        updateOne: {
          filter: { userId: user.userId, kind: "income", nameLower: name.toLowerCase() },
          update: {
            $setOnInsert: {
              _id: crypto.randomUUID(),
              userId: user.userId,
              name,
              nameLower: name.toLowerCase(),
              kind: "income",
              color: null,
              created_at: now,
            },
          },
          upsert: true,
        },
      })),
    ];
    await db.collection("categories").bulkWrite(categoryOps as never[], { ordered: false });
  }

  const existingReminders = await db
    .collection("reminders")
    .countDocuments({ userId: user.userId }, { limit: 1 });
  if (existingReminders === 0) {
    const reminderOps = DEFAULT_REMINDER_TYPES.map((type) => ({
      updateOne: {
        filter: { userId: user.userId, type },
        update: {
          $setOnInsert: {
            _id: crypto.randomUUID(),
            userId: user.userId,
            type,
            enabled: true,
            created_at: now,
            updated_at: now,
          },
        },
        upsert: true,
      },
    }));
    await db.collection("reminders").bulkWrite(reminderOps as never[], { ordered: false });
  }
}
