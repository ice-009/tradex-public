import type { Metadata } from "next";
import { KitGallery } from "@/terminal/KitGallery";

// The UI kit gallery (#145): every shared component in its variants and states.
// A developer reference; it reads no data and needs no account.
export const metadata: Metadata = {
  title: "UI kit · Tradex",
  description: "The Tradex UI kit: shared panel components in every variant and state.",
  robots: { index: false, follow: false },
};

export default function Kit() {
  return <KitGallery />;
}
