import { notFound } from "next/navigation";
import type { Translation } from "@/lib/bible-api";
import { TRANSLATION_COOKIE } from "@/lib/reader-cookies";
import Page, { getServerSideProps } from "@/pages/[book]/[chapter]/[verse]";

type Request = { params: Promise<{ book: string; chapter: string; verse: string }> };
export async function loadVerse({ params }: Request, translation: Translation = "web") {
  const req = { cookies: { [TRANSLATION_COOKIE]: translation } };
  const result = await getServerSideProps({ params: await params, req });
  if (!result.props) notFound();
  return result.props;
}
export default async function renderVerse(request: Request, translation?: Translation) {
  return <Page {...await loadVerse(request, translation)} />;
}
