/** What the compatibility check reports (docs/product/EMAIL_BROADCASTS.md, "Compatibility check"). Plain data: it is saved on the draft as JSON. */

export type Severity = "error" | "warning";

/** Where an issue came from: the support table for mail apps, one of our own rules, or the markup check. */
export type IssueSource = "client-support" | "rule" | "structure";

export type CompatIssue = {
  /** Stable name of the rule or feature, for tests and for telling two issues apart. */
  id: string;
  severity: Severity;
  source: IssueSource;
  /** One short line a staff member understands. */
  title: string;
  /** What goes wrong for the reader, in plain words. */
  detail: string;
  /** What to do about it, when there is something to do. */
  fix?: string;
  /** The mail apps affected, by name ("Gmail", "Outlook for Windows"); empty when it is about every app. */
  clients: string[];
  /** A few words from the email near the problem, so the writer can find the block. */
  where?: string;
};

export type CompatCheck = {
  /** Hash of everything checked (subject, preview text, html, text, and the versions below): a different hash means a stale result. */
  hash: string;
  checkedAt: string;
  /** The `caniemail` package version and the date of its support data. */
  dataVersion: string;
  errors: number;
  warnings: number;
  issues: CompatIssue[];
};

/** What the rules look at: the email exactly as one person receives it. */
export type CheckInput = {
  subject: string;
  preheader: string;
  html: string;
  text: string;
};

export type CompatLimits = {
  maxHtmlBytes: number;
  warnHtmlBytes: number;
  subjectWarnChars: number;
  subjectMaxChars: number;
  preheaderWarnChars: number;
};

/** What the final render must carry, which only the server knows. */
export type FooterExpectations = {
  /** The start of every unsubscribe link (`<app url>/unsubscribe`). */
  unsubscribeUrlPrefix: string;
  postalAddress: string;
};
