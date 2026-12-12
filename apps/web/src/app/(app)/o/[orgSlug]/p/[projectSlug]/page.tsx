import { ProjectOverview } from "@/components/ProjectOverview";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function ProjectOverviewPage({ params }: { params: Promise<Slugs> }) {
  const scope = await params;
  return <ProjectOverview key={JSON.stringify([scope.orgSlug, scope.projectSlug])} {...scope} />;
}
