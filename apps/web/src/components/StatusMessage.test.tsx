import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { LoadingMessage, StatusMessage } from "./StatusMessage";

describe("StatusMessage", () => {
  it("announces an error assertively and keeps its test id", () => {
    render(<StatusMessage testId="vault-error">Upload failed.</StatusMessage>);

    const message = screen.getByTestId("vault-error");
    expect(message).toHaveAttribute("role", "alert");
    expect(message).toHaveTextContent("Upload failed.");
  });

  it("announces a notice politely", () => {
    render(
      <StatusMessage testId="drafts-deleted" tone="notice">
        Saved drafts deleted.
      </StatusMessage>,
    );

    expect(screen.getByTestId("drafts-deleted")).toHaveAttribute(
      "role",
      "status",
    );
  });
});

describe("StatusMessage id", () => {
  it("renders an id so a control can point at its own message", () => {
    render(
      <StatusMessage testId="file-error" id="file-error">
        That file is empty.
      </StatusMessage>,
    );

    expect(screen.getByTestId("file-error")).toHaveAttribute("id", "file-error");
  });
});

describe("LoadingMessage", () => {
  it("is a polite status with the page's existing test id", () => {
    render(<LoadingMessage testId="vault-loading" />);

    const message = screen.getByTestId("vault-loading");
    expect(message).toHaveAttribute("role", "status");
    expect(message).toHaveTextContent("Loading…");
  });
});
