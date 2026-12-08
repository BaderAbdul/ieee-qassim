import EventAttendees from '@/components/admin/EventAttendees';

export default async function AttendeesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EventAttendees key={id} />;
}
