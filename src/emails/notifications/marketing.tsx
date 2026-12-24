import * as React from "react";
import { NotificationEmail, type NotificationEmailProps } from "./NotificationEmail";

/**
 * The sample of the marketing kind (Admin → Test Notifications, the gallery). A real broadcast is written in the
 * editor and rendered by src/lib/email-broadcasts.ts, not by this template.
 */
export function MarketingEmail(props: NotificationEmailProps) {
  return <NotificationEmail {...props} intro={props.text} buttonLabel="Open" />;
}

export default MarketingEmail;
