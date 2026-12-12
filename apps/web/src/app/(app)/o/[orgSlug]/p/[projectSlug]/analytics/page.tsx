import { ProjectAnalytics } from "@/components/ProjectAnalytics";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function AnalyticsPage({ params }: { params: Promise<Slugs> }) {
  const scope = await params;
  return <ProjectAnalytics key={JSON.stringify([scope.orgSlug, scope.projectSlug])} {...scope} />;
}
