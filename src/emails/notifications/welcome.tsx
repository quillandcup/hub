import * as React from "react";
import { Button, Text } from "react-email";
import { EmailLayout, EmailHeading, EmailBody, EmailDivider, colors, fonts } from "../../../supabase/emails/layout";
import type { NotificationEmailProps } from "./NotificationEmail";

/** What a new member can do first, each as a benefit with one plain line. The same for every member. */
const FIRST_THINGS = [
  { lead: "Write beside someone.", line: "Prickles are our small, friendly writing sessions. Pick one and put it on your calendar." },
  { lead: "Keep your work close.", line: "Add a project and a goal under Writing, so your progress has a home." },
  { lead: "Meet your people.", line: "Browse Members to find writers who are working on the same kind of thing." },
] as const;

/**
 * The welcome is laid out for skimming, not as one block: a greeting, a short paragraph, three lines to try, then the button.
 * The message text (the first paragraph) is the same text the Hub shows, so the two cannot drift.
 */
export function WelcomeEmail({ text, title, url, footerLinks, postalAddress }: NotificationEmailProps) {
  return (
    <EmailLayout preview={text} footerLinks={footerLinks} postalAddress={postalAddress}>
      <EmailHeading>{title ?? "Welcome home, writer"}</EmailHeading>

      <EmailBody>{text}</EmailBody>

      <Text style={{ fontSize: "16px", color: colors.headingText, margin: "24px 0 8px" }}>Three good things to try first</Text>
      {FIRST_THINGS.map((item) => (
        <Text key={item.lead} style={{ fontSize: "16px", lineHeight: "1.6", color: colors.bodyText, margin: "0 0 12px" }}>
          <strong style={{ color: colors.headingText }}>{item.lead}</strong> {item.line}
        </Text>
      ))}

      {url && (
        <>
          <Button
            href={url}
            style={{
              display: "block",
              width: "fit-content",
              margin: "32px auto",
              backgroundColor: colors.headingText,
              color: "#ffffff",
              padding: "14px 36px",
              borderRadius: "4px",
              fontSize: "15px",
              fontFamily: fonts.serif,
              letterSpacing: "0.03em",
              textDecoration: "none",
            }}
          >
            Come on in
          </Button>

          <EmailBody>We are so glad you are here.</EmailBody>

          <EmailDivider />

          <Text style={{ fontSize: "13px", color: colors.mutedText, textAlign: "center", margin: "0" }}>
            Button not working? Copy and paste this link into your browser:{" "}
            <a href={url} style={{ color: colors.accent, wordBreak: "break-all" }}>
              {url}
            </a>
          </Text>
        </>
      )}
    </EmailLayout>
  );
}

export default WelcomeEmail;
