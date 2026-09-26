import { randomUUID } from "node:crypto";
import { getDatabase } from "../db/mongodb";
import type { AutomationLogDocument } from "./types";

export async function writeAutomationLog(
  event: string,
  message: string,
  fields: Omit<AutomationLogDocument, "_id" | "event" | "message" | "createdAt"> = {},
): Promise<void> {
  const entry: AutomationLogDocument = {
    _id: randomUUID(),
    event,
    message,
    ...fields,
    createdAt: new Date(),
  };
  await (await getDatabase()).collection<AutomationLogDocument>("automation_logs").insertOne(entry);
}
