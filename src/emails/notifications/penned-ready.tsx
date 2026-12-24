import * as React from "react";
import { NotificationEmail, type NotificationEmailProps } from "./NotificationEmail";

export function PennedReadyEmail(props: NotificationEmailProps) {
  return <NotificationEmail {...props} intro={props.text} buttonLabel="See your year" />;
}

export default PennedReadyEmail;
