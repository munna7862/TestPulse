import { ProjectFlakyTests } from "@/components/ProjectFlakyTests";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function FlakyTestsPage({ params }: { params: Promise<Slugs> }) {
  const scope = await params;
  return <ProjectFlakyTests key={JSON.stringify([scope.orgSlug, scope.projectSlug])} {...scope} />;
}
