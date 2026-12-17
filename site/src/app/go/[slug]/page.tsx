import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  SPONSORS,
  UNKNOWN_PLACEMENT,
  getSponsor,
  legacyHopScript,
  sponsorLink,
} from "@/lib/sponsors";
import SponsorCard from "./SponsorCard";

// Static export: only the sponsor slugs returned here are built; anything else 404s.
export const dynamicParams = false;

export function generateStaticParams() {
  return SPONSORS.map((s) => ({ slug: s.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const sponsor = getSponsor(slug);
  if (!sponsor) return {};
  return {
    title: `Continuing to ${sponsor.name}`,
    // A forwarding hop is not a destination: keep it out of the index so it
    // never competes with the sponsor's own pages in search.
    robots: { index: false, follow: false },
  };
}

/**
 * The old sponsor link, kept so links already published keep working. An
 * inline script forwards to go.wigolo.app while the HTML is still parsing; the
 * card is only seen without JS, and its link goes the same way.
 */
export default async function SponsorGoPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const sponsor = getSponsor(slug);
  if (!sponsor) notFound();

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: legacyHopScript(sponsor.slug) }} />
      <SponsorCard sponsor={sponsor} target={sponsorLink(sponsor.slug, UNKNOWN_PLACEMENT)} />
    </>
  );
}
