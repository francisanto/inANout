import type { Db } from "mongodb";

type Doc = Record<string, unknown>;

function equalsValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a != null && b != null && typeof a === "object" && typeof b === "object") {
    return String(a) === String(b);
  }
  return false;
}

function matchesFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    if (key === "$and" && Array.isArray(cond)) {
      if (!cond.every((sub) => matchesFilter(doc, sub as Doc))) return false;
      continue;
    }
    if (key === "$or" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub as Doc))) return false;
      continue;
    }
    const val = doc[key];
    if (
      cond !== null &&
      typeof cond === "object" &&
      !Array.isArray(cond) &&
      !(cond instanceof Date)
    ) {
      const opObj = cond as Record<string, unknown>;
      if ("$ne" in opObj && equalsValue(val, opObj["$ne"])) return false;
      if (
        "$in" in opObj &&
        Array.isArray(opObj["$in"]) &&
        !opObj["$in"].some((item) => equalsValue(val, item))
      ) {
        return false;
      }
      if ("$eq" in opObj && !equalsValue(val, opObj["$eq"])) return false;
      if (Object.keys(opObj).some((k) => !k.startsWith("$")) && !equalsValue(val, cond)) {
        return false;
      }
    } else if (!equalsValue(val, cond)) {
      return false;
    }
  }
  return true;
}

function applyUpdate(doc: Doc, update: Doc, isInsert: boolean): Doc {
  const next: Doc = { ...doc };
  if (update["$set"] && typeof update["$set"] === "object") {
    Object.assign(next, update["$set"]);
  }
  if (isInsert && update["$setOnInsert"] && typeof update["$setOnInsert"] === "object") {
    Object.assign(next, update["$setOnInsert"]);
  }
  if (update["$inc"] && typeof update["$inc"] === "object") {
    for (const [k, delta] of Object.entries(update["$inc"] as Record<string, number>)) {
      next[k] = Number(next[k] ?? 0) + delta;
    }
  }
  return next;
}

export function createInMemoryDb(): {
  db: Db;
  collections: Map<string, Doc[]>;
  indexes: Map<string, Array<{ spec: Doc; opts?: Doc }>>;
} {
  const collections = new Map<string, Doc[]>();
  const indexes = new Map<string, Array<{ spec: Doc; opts?: Doc }>>();

  const getRows = (name: string): Doc[] => {
    let rows = collections.get(name);
    if (!rows) {
      rows = [];
      collections.set(name, rows);
    }
    return rows;
  };

  const db = {
    collection(name: string) {
      const rows = getRows(name);
      return {
        async createIndex(spec: Doc, opts?: Doc) {
          const list = indexes.get(name) ?? [];
          list.push({ spec, ...(opts ? { opts } : {}) });
          indexes.set(name, list);
          return `${name}_idx`;
        },
        async countDocuments(filter: Doc = {}, options?: { limit?: number }) {
          const matched = rows.filter((r) => matchesFilter(r, filter));
          return options?.limit ? Math.min(matched.length, options.limit) : matched.length;
        },
        async findOne(filter: Doc) {
          const found = rows.find((r) => matchesFilter(r, filter));
          return found ? structuredClone(found) : null;
        },
        find(filter: Doc = {}) {
          let result = rows.filter((r) => matchesFilter(r, filter)).map((r) => structuredClone(r));
          const cursor = {
            sort(sortSpec: Record<string, 1 | -1>) {
              const entries = Object.entries(sortSpec);
              result.sort((a, b) => {
                for (const [field, dir] of entries) {
                  const av = a[field] ?? "";
                  const bv = b[field] ?? "";
                  if (av < bv) return dir === 1 ? -1 : 1;
                  if (av > bv) return dir === 1 ? 1 : -1;
                }
                return 0;
              });
              return cursor;
            },
            skip(n: number) {
              result = result.slice(n);
              return cursor;
            },
            limit(n: number) {
              result = result.slice(0, n);
              return cursor;
            },
            async toArray() {
              return result;
            },
          };
          return cursor;
        },
        aggregate(pipeline: Array<Record<string, unknown>>) {
          let result = rows.map((r) => structuredClone(r));
          for (const stage of pipeline) {
            if ("$match" in stage && stage["$match"] && typeof stage["$match"] === "object") {
              result = result.filter((r) => matchesFilter(r, stage["$match"] as Doc));
            } else if ("$sort" in stage && stage["$sort"] && typeof stage["$sort"] === "object") {
              const entries = Object.entries(stage["$sort"] as Record<string, 1 | -1>);
              result.sort((a, b) => {
                for (const [field, dir] of entries) {
                  const av = a[field] ?? "";
                  const bv = b[field] ?? "";
                  if (av < bv) return dir === 1 ? -1 : 1;
                  if (av > bv) return dir === 1 ? 1 : -1;
                }
                return 0;
              });
            } else if ("$skip" in stage && typeof stage["$skip"] === "number") {
              result = result.slice(stage["$skip"]);
            } else if ("$limit" in stage && typeof stage["$limit"] === "number") {
              result = result.slice(0, stage["$limit"]);
            }
          }
          return {
            async toArray() {
              return result;
            },
          };
        },
        async insertOne(doc: Doc) {
          rows.push(structuredClone(doc));
          return { acknowledged: true, insertedId: doc["_id"] };
        },
        async updateOne(filter: Doc, update: Doc, options?: { upsert?: boolean }) {
          const idx = rows.findIndex((r) => matchesFilter(r, filter));
          if (idx === -1) {
            if (options?.upsert) {
              const base = Object.fromEntries(
                Object.entries(filter).filter(([, v]) => typeof v !== "object" || v === null),
              );
              rows.push(applyUpdate(base, update, true));
              return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
            }
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          }
          const updated = applyUpdate(rows[idx]!, update, false);
          rows[idx] = updated;
          return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
        },
        async findOneAndUpdate(filter: Doc, update: Doc) {
          const idx = rows.findIndex((r) => matchesFilter(r, filter));
          if (idx === -1) return null;
          rows[idx] = applyUpdate(rows[idx]!, update, false);
          return structuredClone(rows[idx]!);
        },
        async deleteOne(filter: Doc) {
          const idx = rows.findIndex((r) => matchesFilter(r, filter));
          if (idx === -1) return { deletedCount: 0 };
          rows.splice(idx, 1);
          return { deletedCount: 1 };
        },
        async deleteMany(filter: Doc) {
          let deletedCount = 0;
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (matchesFilter(rows[i]!, filter)) {
              rows.splice(i, 1);
              deletedCount += 1;
            }
          }
          return { deletedCount };
        },
        async bulkWrite(ops: Array<{ updateOne: { filter: Doc; update: Doc; upsert?: boolean } }>) {
          let upsertedCount = 0;
          for (const op of ops) {
            const res = await this.updateOne(op.updateOne.filter, op.updateOne.update, {
              upsert: Boolean(op.updateOne.upsert),
            });
            upsertedCount += res.upsertedCount;
          }
          return { upsertedCount };
        },
      };
    },
  } as unknown as Db;

  return { db, collections, indexes };
}
