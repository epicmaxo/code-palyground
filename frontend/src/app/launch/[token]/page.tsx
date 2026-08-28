import { redirect } from 'next/navigation';

export default async function LaunchPage({ params }: { params: Promise<{ token: string }> }) {
  const resolvedParams = await params;
  redirect(`/?token=${resolvedParams.token}`);
}
