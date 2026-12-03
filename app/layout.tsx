import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Fiat Targets",
  description: "Set crypto price targets in the currency you think in.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
