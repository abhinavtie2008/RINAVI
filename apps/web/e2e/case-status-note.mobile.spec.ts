import { test } from "@playwright/test";
import { exerciseCaseStatusNote } from "./caseStatusNote";

test("the case-status explanation fits and stays visible at 390px", async ({
  page,
}) => {
  await exerciseCaseStatusNote(
    page,
    `case-note-mobile-${Date.now()}@example.com`,
  );
});
