import * as React from "react";
import { NotificationEmail, type NotificationEmailProps } from "./NotificationEmail";

export function WelcomeEmail(props: NotificationEmailProps) {
  return <NotificationEmail {...props} intro={props.text} buttonLabel="Go to the sign-in page" />;
}

export default WelcomeEmail;
