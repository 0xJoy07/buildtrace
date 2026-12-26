import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "BuildTrace",
  description: "Turn coding tutorials into step-by-step project guides.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
