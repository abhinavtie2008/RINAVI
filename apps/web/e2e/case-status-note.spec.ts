import { test } from "@playwright/test";
import { exerciseCaseStatusNote } from "./caseStatusNote";

test("case statuses are labelled as recorded by the citizen, in the list and on each case page", async ({
  page,
}) => {
  await exerciseCaseStatusNote(page, `case-note-${Date.now()}@example.com`);
});
