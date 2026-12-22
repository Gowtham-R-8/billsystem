import { DashboardShell } from "@/components/layout/DashboardShell";

export default function UserDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DashboardShell mode="user">{children}</DashboardShell>;
}
