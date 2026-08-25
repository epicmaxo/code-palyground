import { redirect } from 'next/navigation';

export default function LaunchPage({ params }: { params: { token: string } }) {
  redirect(`/?token=${params.token}`);
}
