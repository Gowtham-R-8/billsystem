import { redirect } from "next/navigation";

export default function UserExpensesRedirect() {
  redirect("/dashboard");
}
