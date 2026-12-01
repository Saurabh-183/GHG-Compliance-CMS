import 'server-only';

import mongoose from 'mongoose';
import { Readable } from 'node:stream';

function workbookBucket() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Workbook storage is unavailable.');
  return new mongoose.mongo.GridFSBucket(db, { bucketName: 'reportExcelWorkbooks' });
}

export async function stageReportWorkbook(fileName: string, buffer: Buffer) {
  const upload = workbookBucket().openUploadStream(fileName);
  await new Promise<void>((resolve, reject) => {
    upload.once('finish', resolve);
    upload.once('error', reject);
    upload.end(buffer);
  });
  return upload.id.toString();
}

export function deleteStagedReportWorkbook(id: string) {
  return workbookBucket().delete(new mongoose.Types.ObjectId(id));
}

export function openStagedReportWorkbook(id: string) {
  return workbookBucket().openDownloadStream(new mongoose.Types.ObjectId(id));
}

export async function readStagedReportWorkbook(id: string) {
  return Buffer.concat(await openStagedReportWorkbook(id).toArray());
}

export function reportWorkbookDownload(id: string) {
  return Readable.toWeb(openStagedReportWorkbook(id)) as ReadableStream<Uint8Array>;
}

export function reportWorkbookMimeType(name: string) {
  return /\.xls$/i.test(name)
    ? 'application/vnd.ms-excel'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
}

export const safeReportPathSegment = (value: string) =>
  value.trim().replace(/[\\/:*?"<>|#%{}[\]^\u0060]/g, '-').replace(/\s+/g, ' ').slice(0, 100);
