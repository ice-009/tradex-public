import type { Metadata } from "next";
import { BriefPage } from "@/terminal/BriefPage";

export const metadata: Metadata = {
  title: "Today's brief · Tradex",
  description: "The pre-market brief: today's sealed plan ideas, open trades and their actions, results for your stocks, F&O ban-list changes and data health.",
};

export default function Brief() {
  return <BriefPage />;
}
