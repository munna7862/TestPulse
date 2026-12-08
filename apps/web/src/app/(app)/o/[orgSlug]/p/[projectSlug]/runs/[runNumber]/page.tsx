import { RunDetail } from "@/components/RunDetail";

type RunParams = { orgSlug: string; projectSlug: string; runNumber: string };

export default async function RunDetailPage({ params }: { params: Promise<RunParams> }) {
  const { orgSlug, projectSlug, runNumber } = await params;
  return <RunDetail key={JSON.stringify([orgSlug, projectSlug, runNumber])} {...{ orgSlug, projectSlug, runNumber }} />;
}
