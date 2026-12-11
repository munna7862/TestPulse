import { Suspense } from "react";
import { ProjectTestCases } from "@/components/ProjectTestCases";

type Slugs = { orgSlug: string; projectSlug: string };

export default async function TestCasesPage({ params }: { params: Promise<Slugs> }) {
  const scope = await params;
  return (
    <Suspense fallback={<p role="status">Loading test cases…</p>}>
      <ProjectTestCases key={JSON.stringify([scope.orgSlug, scope.projectSlug])} {...scope} />
    </Suspense>
  );
}
