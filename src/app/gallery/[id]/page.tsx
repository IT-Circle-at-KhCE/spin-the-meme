import { Suspense } from "react";
import { Recreation } from "@/components/booth/Gallery";
import { Shell } from "@/components/booth/Shell";

async function Photo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Recreation id={id} />;
}

export default function RecreationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Shell>
      <Suspense fallback={<p>Loading photo…</p>}>
        <Photo params={params} />
      </Suspense>
    </Shell>
  );
}
