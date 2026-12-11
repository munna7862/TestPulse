import { expect, it } from "vitest";
import { isUnsubscribedFromEmail, unsubscribeFromEmail } from "../src/email-unsubscribes";
import { useTestDatabase } from "./harness";

const database = useTestDatabase();

it("[SC-NOT-017] stores one unsubscribe per user and category, ignores unknown users and cascades on delete", async () => {
  const { db } = database;
  const user = await db.user.create({ data: { name: "Reader", email: "unsub-reader@example.test" } });
  const other = await db.user.create({ data: { name: "Other", email: "unsub-other@example.test" } });

  await unsubscribeFromEmail(db, user.id, "quarantine");
  await unsubscribeFromEmail(db, user.id, "quarantine");
  await unsubscribeFromEmail(db, "019b0000-0000-7000-8000-000000000000", "quarantine");

  await expect(isUnsubscribedFromEmail(db, user.id, "quarantine")).resolves.toBe(true);
  await expect(isUnsubscribedFromEmail(db, user.id, "mentions")).resolves.toBe(false);
  await expect(isUnsubscribedFromEmail(db, other.id, "quarantine")).resolves.toBe(false);
  await expect(db.emailUnsubscribe.count()).resolves.toBe(1);

  await db.user.delete({ where: { id: user.id } });
  await expect(db.emailUnsubscribe.count()).resolves.toBe(0);
});
