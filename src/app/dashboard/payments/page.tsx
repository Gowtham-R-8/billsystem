import { redirect } from "next/navigation";

export default function UserPaymentsRedirect() {
  redirect("/dashboard");
}
