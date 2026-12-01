import mongoose, { Schema, Model, Document } from 'mongoose';

export type ReportExcelStatus = 'AWAITING_CLIENT' | 'SUBMITTED' | 'CHANGES_REQUESTED' | 'APPROVED';

export interface IReportExcelRequest extends Document {
  assessmentId: string;
  facilityId: string;
  companyId: string;
  companyName: string;
  facilityName: string;
  framework: 'RCO' | 'RPO' | 'PAT' | 'CCTS';
  period: string;
  reportTitle: string;
  title: string;
  description: string;
  templateType: 'TEMPLATE_1' | 'TEMPLATE_2' | 'CUSTOM' | 'RCO' | 'PAT'; // RCO/PAT retained for legacy request records
  status: ReportExcelStatus;
  createdBy: string;
  createdByName: string;
  clientUserId?: string;
  dueDate?: Date;
  currentVersion: number;
  approvalLeaseUntil?: Date;
  versions: Array<{
    version: number;
    kind: 'CONSULTANT_TEMPLATE' | 'CLIENT_SUBMISSION';
    fileName: string;
    fileUrl: string;
    fileId?: string;
    folderUrl?: string;
    stagedFileId?: string;
    archiveFileId?: string;
    archiveAuthMode?: 'oauth' | 'service-account';
    uploadedBy: string;
    uploadedByName: string;
    uploadedAt: Date;
    comment?: string;
  }>;
  reviewHistory: Array<{
    action: 'APPROVED' | 'REJECTED';
    reason?: string;
    reviewedBy: string;
    reviewedByName: string;
    reviewedAt: Date;
  }>;
  rejectionReason?: string;
  approvedAt?: Date;
  approvedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const VersionSchema = new Schema({
  version: { type: Number, required: true },
  kind: { type: String, enum: ['CONSULTANT_TEMPLATE', 'CLIENT_SUBMISSION'], required: true },
  fileName: { type: String, required: true },
  fileUrl: { type: String, required: true },
  fileId: String,
  folderUrl: String,
  stagedFileId: String,
  archiveFileId: String,
  archiveAuthMode: { type: String, enum: ['oauth', 'service-account'] },
  uploadedBy: { type: String, required: true },
  uploadedByName: { type: String, required: true },
  uploadedAt: { type: Date, default: Date.now },
  comment: String,
}, { _id: false });

const ReviewSchema = new Schema({
  action: { type: String, enum: ['APPROVED', 'REJECTED'], required: true },
  reason: String,
  reviewedBy: { type: String, required: true },
  reviewedByName: { type: String, required: true },
  reviewedAt: { type: Date, default: Date.now },
}, { _id: false });

const ReportExcelRequestSchema = new Schema<IReportExcelRequest>({
  assessmentId: { type: String, required: true, index: true },
  facilityId: { type: String, required: true, uppercase: true, index: true },
  companyId: { type: String, required: true, index: true },
  companyName: { type: String, required: true },
  facilityName: { type: String, required: true },
  framework: { type: String, enum: ['RCO', 'RPO', 'PAT', 'CCTS'], required: true },
  period: { type: String, required: true },
  reportTitle: { type: String, required: true, trim: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, required: true, trim: true },
  templateType: { type: String, enum: ['TEMPLATE_1', 'TEMPLATE_2', 'CUSTOM', 'RCO', 'PAT'], required: true },
  status: { type: String, enum: ['AWAITING_CLIENT', 'SUBMITTED', 'CHANGES_REQUESTED', 'APPROVED'], default: 'AWAITING_CLIENT', index: true },
  createdBy: { type: String, required: true },
  createdByName: { type: String, required: true },
  clientUserId: String,
  dueDate: Date,
  currentVersion: { type: Number, default: 1 },
  approvalLeaseUntil: Date,
  versions: { type: [VersionSchema], default: [] },
  reviewHistory: { type: [ReviewSchema], default: [] },
  rejectionReason: String,
  approvedAt: Date,
  approvedByName: String,
}, { timestamps: true });

ReportExcelRequestSchema.index({ facilityId: 1, framework: 1, period: 1, reportTitle: 1, createdAt: -1 });

export const ReportExcelRequestModel: Model<IReportExcelRequest> =
  mongoose.models.ReportExcelRequest ||
  mongoose.model<IReportExcelRequest>('ReportExcelRequest', ReportExcelRequestSchema);
