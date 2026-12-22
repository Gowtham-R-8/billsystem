import type { Metadata } from "next";
import "./globals.css";
import { AppProvider } from "@/components/layout/AppProvider";

export const metadata: Metadata = {
  title: "BachelorMate — Shared Room Maintenance & Expense Manager",
  description:
    "Modern shared room & apartment management for bachelors: weekly maintenance, shared shopping list, bill splitting, and real-time expense tracking.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <body className="min-h-full bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
