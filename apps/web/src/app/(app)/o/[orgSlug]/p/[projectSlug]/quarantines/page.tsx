import { ProjectQuarantines } from "@/components/ProjectQuarantines";
import { readQuarantineView } from "@/lib/quarantines";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function ProjectQuarantinePage({
  params,
  searchParams,
}: {
  params: Promise<Slugs>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [scope, query] = await Promise.all([params, searchParams]);
  return (
    <ProjectQuarantines
      key={JSON.stringify([scope.orgSlug, scope.projectSlug])}
      {...scope}
      options={readQuarantineView(query)}
    />
  );
}
