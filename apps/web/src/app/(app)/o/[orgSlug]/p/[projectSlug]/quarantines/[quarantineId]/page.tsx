import { QuarantineRecordHistory } from "@/components/QuarantineRecordHistory";
import { ProjectQuarantineParamsSchema } from "@testpulse/shared";
import { notFound } from "next/navigation";

type Params = { orgSlug: string; projectSlug: string; quarantineId: string };

export default async function QuarantineRecordPage({ params }: { params: Promise<Params> }) {
  const { orgSlug, projectSlug, quarantineId } = await params;
  if (!ProjectQuarantineParamsSchema.shape.quarantineId.safeParse(quarantineId).success) notFound();
  const scope = { orgSlug, projectSlug, quarantineId: quarantineId.toLowerCase() };
  return <QuarantineRecordHistory key={JSON.stringify(scope)} {...scope} />;
}
