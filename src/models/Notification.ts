import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export type NotificationType =
  | 'CLARIFICATION_RAISED'
  | 'CLARIFICATION_RESPONDED'
  | 'EVIDENCE_SUBMITTED'
  | 'REVIEW_REQUESTED'
  | 'DATASET_APPROVED'
  | 'DATASET_REJECTED'
  | 'DEADLINE_EXTENDED'
  | 'DATA_CHECKLIST_SHARED'
  | 'DEADLINE_REMINDER'
  | 'REGULATORY_DATA_REQUESTED'
  | 'REGULATORY_SUBMITTED'
  | 'REGULATORY_APPROVED'
  | 'REGULATORY_RETURNED'
  | 'USER_CREATED'
  | 'FACILITY_CREATED';

/** Raw MongoDB fields. Do not extend Document; Mongoose adds document methods. */
export interface INotification {
  recipientRole: 'CONSULTANT' | 'CLIENT' | 'ADMIN' | 'ALL';
  recipientUserId?: string;
  senderRole: 'CONSULTANT' | 'CLIENT' | 'ADMIN' | 'SYSTEM';
  senderName: string;
  type: NotificationType;
  title: string;
  message: string;
  facilityId?: string;
  linkUrl: string;
  isRead: boolean;
  readAt?: Date;
  createdAt: Date;
  updatedAt?: Date;
}

export type NotificationDocument = HydratedDocument<INotification>;

const NotificationSchema = new Schema<INotification>(
  {
    recipientRole: {
      type: String,
      required: true,
      enum: ['CONSULTANT', 'CLIENT', 'ADMIN', 'ALL'],
    },
    recipientUserId: { type: String },
    senderRole: {
      type: String,
      required: true,
      enum: ['CONSULTANT', 'CLIENT', 'ADMIN', 'SYSTEM'],
    },
    senderName: { type: String, required: true },
    type: {
      type: String,
      required: true,
      enum: [
        'CLARIFICATION_RAISED', 'CLARIFICATION_RESPONDED', 'EVIDENCE_SUBMITTED',
        'REVIEW_REQUESTED', 'DATASET_APPROVED', 'DATASET_REJECTED',
        'DEADLINE_EXTENDED', 'DATA_CHECKLIST_SHARED', 'REGULATORY_DATA_REQUESTED',
        'REGULATORY_SUBMITTED', 'REGULATORY_APPROVED', 'REGULATORY_RETURNED',
        'DEADLINE_REMINDER', 'USER_CREATED', 'FACILITY_CREATED',
      ],
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    facilityId: { type: String },
    linkUrl: { type: String, required: true },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date },
  },
  { timestamps: true }
);

NotificationSchema.index({ recipientRole: 1, isRead: 1, readAt: 1, createdAt: -1 });

// Email only newly created notifications. Saving an existing/read notification
// must never send another email.
NotificationSchema.pre('save', function (this: NotificationDocument) {
  this.$locals.sendClientEmail = this.isNew;
});

NotificationSchema.post('save', function (doc: NotificationDocument) {
  if (
    doc.$locals.sendClientEmail === true &&
    (doc.recipientRole === 'CLIENT' || doc.recipientRole === 'ALL')
  ) {
    void import('@/lib/notificationEmail')
      .then(({ emailClientNotification }) => emailClientNotification(doc))
      .catch((error) => console.error('Notification email delivery failed:', error));
  }
});

export const Notification: Model<INotification> =
  (mongoose.models.Notification as Model<INotification> | undefined) ||
  mongoose.model<INotification>('Notification', NotificationSchema);

export const NotificationModel = Notification;
