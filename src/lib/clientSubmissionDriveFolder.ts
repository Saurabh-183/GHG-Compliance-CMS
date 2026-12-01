import 'server-only';

import { extractFinancialYear } from '@/lib/driveInventory';
import { VaultPlacementError } from '@/lib/driveVaultServer';
import type { VaultDocumentCategory } from '@/lib/driveVaultShared';
import { DriveItemModel } from '@/models/DriveItem';

export class ClientSubmissionFolderConflict extends VaultPlacementError {}

export async function findClientSubmissionDriveFolder(
  facilityId: string,
  period: string,
  category: VaultDocumentCategory,
) {
  const financialYear = extractFinancialYear(period);
  if (!financialYear) return null;

  const filter = { facilityId, financialYear, isFolder: true, trashed: false };
  const categoryFolders = await DriveItemModel.find({
    ...filter, category, mappingType: 'CATEGORY',
  }).limit(2).lean();
  if (categoryFolders.length > 1) {
    throw new ClientSubmissionFolderConflict('More than one Drive folder is mapped to this facility, financial year and document category. Ask an administrator to resolve the folder mapping before uploading.');
  }
  if (categoryFolders.length === 1) return categoryFolders[0];

  const yearFolders = await DriveItemModel.find({
    ...filter, mappingType: 'FINANCIAL_YEAR',
  }).limit(2).lean();
  if (yearFolders.length > 1) {
    throw new ClientSubmissionFolderConflict('More than one Drive folder is mapped to this facility and financial year. Ask an administrator to resolve the folder mapping before uploading.');
  }
  return yearFolders[0] ?? null;
}
