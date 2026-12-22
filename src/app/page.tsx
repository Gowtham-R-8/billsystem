import { redirect } from "next/navigation";
import { getCurrentSessionUser } from "@/lib/auth";

export default async function HomePage() {
  const ctx = await getCurrentSessionUser();

  if (ctx) {
    if (ctx.profile.must_change_password) {
      redirect("/change-password");
    }
    if (ctx.profile.role === "admin") {
      redirect("/admin");
    }
    redirect("/dashboard");
  }

  redirect("/login");
}
