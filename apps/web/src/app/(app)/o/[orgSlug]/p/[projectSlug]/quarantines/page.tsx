import { ProjectQuarantines } from "@/components/ProjectQuarantines";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function ProjectQuarantinePage({ params }: { params: Promise<Slugs> }) {
  const scope = await params;
  return <ProjectQuarantines key={JSON.stringify([scope.orgSlug, scope.projectSlug])} {...scope} />;
}
