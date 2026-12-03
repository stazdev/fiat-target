import { Dashboard } from "../../../components/dashboard";

export default async function ExecutePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Dashboard executeId={id} />;
}
