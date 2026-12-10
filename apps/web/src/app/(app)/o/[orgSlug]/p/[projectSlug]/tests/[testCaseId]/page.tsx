import { TestCaseDetail } from "@/components/TestCaseDetail";

type TestParams = { orgSlug: string; projectSlug: string; testCaseId: string };

export default async function TestCasePage({ params }: { params: Promise<TestParams> }) {
  const scope = await params;
  return <TestCaseDetail key={JSON.stringify([scope.orgSlug, scope.projectSlug, scope.testCaseId])} {...scope} />;
}
