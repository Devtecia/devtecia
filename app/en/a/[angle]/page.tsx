import { notFound } from 'next/navigation';
import HomePage from '../../../components/home-page';
import { pageMetadata } from '../../../i18n';
import { ANGLES, isAngle } from '../../../../lib/campaign';

// The home page with the hero of one campaign angle. next.config.mjs serves it for /en?a=<angle>, so the ad's
// headline is already in the static HTML. Same metadata as the home: the canonical stays the plain home page.
export const metadata = pageMetadata('en', 'home');
export const dynamicParams = false;

export function generateStaticParams() {
  return ANGLES.map(angle => ({ angle }));
}

export default async function AngleHome({ params }: { params: Promise<{ angle: string }> }) {
  const { angle } = await params;
  if (!isAngle(angle)) notFound();
  return <HomePage locale="en" angle={angle} />;
}
