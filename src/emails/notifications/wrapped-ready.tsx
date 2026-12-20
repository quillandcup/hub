import * as React from "react";
import { NotificationEmail, type NotificationEmailProps } from "./NotificationEmail";

export function WrappedReadyEmail(props: NotificationEmailProps) {
  return <NotificationEmail {...props} intro={props.text} buttonLabel="See your year" />;
}

export default WrappedReadyEmail;
