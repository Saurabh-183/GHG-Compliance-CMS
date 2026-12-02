import type { INotification } from '@/models/Notification';
import { UserModel } from '@/models/User';
import { FacilityModel } from '@/models/Facility';
import { sendNotificationEmail } from '@/lib/nodemailer';

export type NotificationEmailPayload = Pick<
  INotification,
  'recipientRole' | 'recipientUserId' | 'title' | 'message' | 'facilityId' | 'linkUrl'
>;

/**
 * Resolve client recipients from the notification's explicit user target or
 * facility ownership. Email failures are isolated per recipient.
 */
export async function emailClientNotification(
  notification: NotificationEmailPayload
): Promise<void> {
  if (notification.recipientRole !== 'CLIENT' && notification.recipientRole !== 'ALL') return;

  const baseClientFilter = { role: 'CLIENT', status: 'ACTIVE' } as const;
  let recipients: Array<{ email: string }> = [];

  if (notification.recipientRole === 'ALL') {
    recipients = await UserModel.find(baseClientFilter).select('email').lean();
  } else if (notification.recipientUserId) {
    recipients = await UserModel.find({
      ...baseClientFilter,
      _id: notification.recipientUserId,
    }).select('email').lean();
  } else if (notification.facilityId) {
    const facility = await FacilityModel.findOne({ facilityId: notification.facilityId })
      .select('facilityId clientGroupId')
      .lean();

    if (!facility) {
      console.warn(`Notification email skipped: facility ${notification.facilityId} was not found.`);
      return;
    }

    const clientFilter: Record<string, unknown> = { ...baseClientFilter };
    if (facility.clientGroupId) {
      clientFilter.$or = [
        { clientGroupId: facility.clientGroupId },
        { authorizedFacilityIds: facility.facilityId },
      ];
    } else {
      clientFilter.authorizedFacilityIds = facility.facilityId;
    }

    recipients = await UserModel.find(clientFilter).select('email').lean();
  } else {
    // A role-wide client notification without a facility or explicit user is
    // intentionally delivered to all active clients.
    recipients = await UserModel.find(baseClientFilter).select('email').lean();
  }

  const uniqueEmails = [...new Set(
    recipients
      .map((recipient) => recipient.email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email))
  )];

  const results = await Promise.allSettled(
    uniqueEmails.map((email) => sendNotificationEmail(email, notification))
  );

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`Failed to email notification to ${uniqueEmails[index]}:`, result.reason);
    }
  });
}
