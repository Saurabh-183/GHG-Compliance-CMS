import 'server-only';

import { GOOGLE_DRIVE_FOLDER_ID, GOOGLE_DRIVE_FOLDER_URL } from '@/lib/gdrive';
import {
  buildVaultIngestResult,
  inferVaultCategory,
  buildVaultFolderPath,
  parseGoogleDriveUrl,
  type VaultIngestInput,
  type VaultIngestResult,
} from '@/lib/driveVaultShared';
import {
  createDriveArchiveClient,
  createDriveWriteClient,
  isDriveServiceAccountConfigured,
  isDriveVaultSyncConfigured,
  type DriveArchiveClient,
} from '@/lib/driveVaultAuth';
import { saveLocalVaultUpload } from '@/lib/localVaultUpload';

export { isDriveVaultSyncConfigured };

export class VaultPlacementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultPlacementError';
  }
}

type DriveV3 = import('googleapis').drive_v3.Drive;

export interface VaultPlacementResult {
  vaultUrl: string;
  vaultFolderUrl: string;
  vaultTargetFolderId: string;
  vaultFileId: string;
}

export async function ingestClientDriveLink(input: VaultIngestInput): Promise<VaultIngestResult> {
  const draft = buildVaultIngestResult(input);
  const synced = await syncToComplianceVault({
    sourceUrl: input.sourceUrl,
    vaultFolderPath: draft.vaultFolderPath,
    fileName: draft.fileName,
  });

  if (synced) {
    return buildVaultIngestResult(input, {
      url: synced.vaultUrl,
      vaultUrl: synced.vaultUrl,
      vaultFolderUrl: synced.vaultFolderUrl,
      vaultTargetFolderId: synced.vaultTargetFolderId,
      vaultFileId: synced.vaultFileId,
      ingestionMode: 'DRIVE_API_COPIED',
    });
  }

  if (isDriveVaultSyncConfigured()) {
    throw new VaultPlacementError(
      'Could not save this document into the compliance vault folder. Ensure the vault Google account can open the client link ' +
        `(or share the file with your vault account). Vault root: ${GOOGLE_DRIVE_FOLDER_URL}`
    );
  }

  return buildVaultIngestResult(input, {
    vaultFolderUrl: GOOGLE_DRIVE_FOLDER_URL,
    vaultTargetFolderId: GOOGLE_DRIVE_FOLDER_ID,
    ingestionMode: 'VAULT_INDEXED',
  });
}

/** Upload bytes from the client portal into the vault folder tree. */
export async function uploadBytesToComplianceVault(args: {
  vaultFolderPath: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  targetFolderId?: string;
  archive?: DriveArchiveClient & { fileId: string; subfolder: string };
}): Promise<VaultPlacementResult> {
  const rootFolderId = args.targetFolderId || process.env.GDRIVE_FOLDER_ID || GOOGLE_DRIVE_FOLDER_ID;
  const destination = await resolveVaultWriteDestination(rootFolderId, args.archive);
  if (!destination) {
    const allowLocal =
      process.env.NODE_ENV !== 'production' ||
      process.env.GDRIVE_ENABLE_LOCAL_VAULT_FALLBACK === 'true';
    if (!args.archive && allowLocal && !isDriveVaultSyncConfigured()) {
      return saveLocalVaultUpload(args);
    }
    throw new VaultPlacementError(
      'Automatic vault upload is not configured. Add GDRIVE_SERVICE_ACCOUNT_* to .env and share the vault folder with that account, or paste a Google Drive link instead of using direct upload.'
    );
  }

  const { drive, sharedDriveId } = destination;
  const folderPath = args.targetFolderId ? '' : args.vaultFolderPath;
  const archivePath = args.archive ? [folderPath, args.archive.subfolder].filter(Boolean).join('/') : folderPath;
  const targetFolderId = await ensureFolderPath(drive, rootFolderId, archivePath, sharedDriveId);
  const targetFolderUrl = `https://drive.google.com/drive/folders/${targetFolderId}`;

  const { Readable } = await import('stream');
  const createRes = await drive.files.create({
    requestBody: {
      id: args.archive?.fileId,
      name: args.fileName,
      parents: [targetFolderId],
    },
    media: {
      mimeType: args.mimeType || 'application/octet-stream',
      body: Readable.from(args.buffer),
    },
    fields: 'id',
    supportsAllDrives: true,
  }).catch(async (error: unknown) => {
    if (!args.archive || (error as { response?: { status?: number } })?.response?.status !== 409) throw error;
    const existing = await drive.files.get({
      fileId: args.archive.fileId,
      fields: 'id,parents,trashed',
      supportsAllDrives: true,
    });
    if (existing.data.trashed || !existing.data.parents?.includes(targetFolderId)) throw error;
    return existing;
  });

  const vaultFileId = createRes.data.id;
  if (!vaultFileId) {
    throw new VaultPlacementError('Drive API did not return a file id after upload.');
  }

  return {
    vaultUrl: `https://drive.google.com/file/d/${vaultFileId}/view`,
    vaultFolderUrl: targetFolderUrl,
    vaultTargetFolderId: targetFolderId,
    vaultFileId,
  };
}

export function buildVaultContextFromRequirement(
  requirement: VaultIngestInput['requirement'],
  clientGroupCode?: string,
  clientGroupName?: string,
  description?: string
): { vaultFolderPath: string; fileName: string; vaultCategory: ReturnType<typeof inferVaultCategory> } {
  const vaultCategory = inferVaultCategory(requirement, description || '');
  const vaultFolderPath = buildVaultFolderPath(
    {
      requirement,
      clientGroupCode,
      clientGroupName,
    },
    vaultCategory
  );
  const stamp = new Date().toISOString().slice(0, 10);
  const slug = requirement.title
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  const fileName = `${stamp}_${slug}_upload`;
  return { vaultFolderPath, fileName, vaultCategory };
}

async function syncToComplianceVault(args: {
  sourceUrl: string;
  vaultFolderPath: string;
  fileName: string;
}): Promise<VaultPlacementResult | null> {
  if (!isDriveVaultSyncConfigured()) {
    return null;
  }

  const parsed = parseGoogleDriveUrl(args.sourceUrl);
  if (!parsed.resourceId) {
    return null;
  }

  const rootFolderId = process.env.GDRIVE_FOLDER_ID || GOOGLE_DRIVE_FOLDER_ID;
  const destination = await resolveVaultWriteDestination(rootFolderId);
  if (!destination) return null;
  const { drive, sharedDriveId } = destination;
  let targetFolderId: string;
  try {
    targetFolderId = await ensureFolderPath(drive, rootFolderId, args.vaultFolderPath, sharedDriveId);
  } catch (error) {
    console.warn('Unable to prepare compliance vault destination:', error);
    throw new VaultPlacementError('The compliance vault folder could not be prepared. Ask your administrator to check the vault connection and folder permissions.');
  }

  try {
    const targetFolderUrl = `https://drive.google.com/drive/folders/${targetFolderId}`;

    if (parsed.resourceType === 'folder') {
      const shortcut = await createShortcut(drive, {
        targetId: parsed.resourceId,
        targetMimeType: 'application/vnd.google-apps.folder',
        parentFolderId: targetFolderId,
        name: args.fileName,
      });
      return {
        vaultUrl: targetFolderUrl,
        vaultFolderUrl: targetFolderUrl,
        vaultTargetFolderId: targetFolderId,
        vaultFileId: shortcut,
      };
    }

    const vaultFileId = await copyOrShortcutFile(drive, {
      sourceFileId: parsed.resourceId,
      parentFolderId: targetFolderId,
      fileName: args.fileName,
    });

    return {
      vaultUrl: `https://drive.google.com/file/d/${vaultFileId}/view`,
      vaultFolderUrl: targetFolderUrl,
      vaultTargetFolderId: targetFolderId,
      vaultFileId,
    };
  } catch (err) {
    console.warn('Compliance vault sync failed:', err);
    throw new VaultPlacementError('The Drive document could not be added to the vault. Check that the vault Google account can open the link, or attach the file directly.');
  }
}

async function resolveVaultDriveId(drive: DriveV3, folderId: string): Promise<string | undefined> {
  const { data } = await drive.files.get({
    fileId: folderId,
    supportsAllDrives: true,
    fields: 'driveId,mimeType,trashed,capabilities(canAddChildren)',
  }).catch((error: unknown) => {
    console.warn('Unable to read compliance vault destination:', error);
    throw new VaultPlacementError('The compliance vault is unavailable. Ask your administrator to check the configured Drive folder and the vault account’s access.');
  });
  if (data.trashed || data.mimeType !== 'application/vnd.google-apps.folder') {
    throw new VaultPlacementError('The compliance vault destination must be an active Google Drive folder.');
  }
  if (data.capabilities?.canAddChildren === false) {
    throw new VaultPlacementError('The vault Google account needs permission to add files and folders to the compliance vault.');
  }
  return data.driveId || undefined;
}

async function resolveVaultWriteDestination(folderId: string, archive?: DriveArchiveClient) {
  const drive = archive?.drive ?? await createDriveWriteClient();
  if (!drive) return null;
  const sharedDriveId = await resolveVaultDriveId(drive, folderId);
  if (sharedDriveId || archive?.authMode === 'oauth' || (!archive && !isDriveServiceAccountConfigured())) {
    return { drive, sharedDriveId };
  }
  if (!archive) {
    const oauth = await createDriveArchiveClient();
    if (oauth?.authMode === 'oauth') {
      return { drive: oauth.drive, sharedDriveId: await resolveVaultDriveId(oauth.drive, folderId) };
    }
  }
  throw new VaultPlacementError('The compliance vault is in My Drive. Ask your administrator to connect its owner using Google OAuth or move it to a Google Workspace shared drive.');
}

function escapeDriveQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureFolderPath(
  drive: DriveV3,
  rootFolderId: string,
  vaultFolderPath: string,
  sharedDriveId?: string
): Promise<string> {
  const segments = vaultFolderPath.split('/').filter(Boolean);
  let parentId = rootFolderId;

  for (const segment of segments) {
    parentId = await findOrCreateFolder(drive, parentId, segment, sharedDriveId);
  }

  return parentId;
}

async function findOrCreateFolder(
  drive: DriveV3,
  parentId: string,
  folderName: string,
  sharedDriveId?: string
): Promise<string> {
  const q = [
    `name='${escapeDriveQuery(folderName)}'`,
    `'${parentId}' in parents`,
    "mimeType='application/vnd.google-apps.folder'",
    'trashed=false',
  ].join(' and ');

  const listRes = await drive.files.list({
    q,
    fields: 'files(id, name)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
    ...(sharedDriveId ? { corpora: 'drive' as const, driveId: sharedDriveId } : {}),
  });

  const existing = listRes.data.files?.[0];
  if (existing?.id) {
    return existing.id;
  }

  const createRes = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  });

  if (!createRes.data.id) {
    throw new Error(`Failed to create vault folder segment: ${folderName}`);
  }

  return createRes.data.id;
}

async function copyOrShortcutFile(
  drive: DriveV3,
  args: { sourceFileId: string; parentFolderId: string; fileName: string }
): Promise<string> {
  try {
    const copyRes = await drive.files.copy({
      fileId: args.sourceFileId,
      requestBody: {
        name: args.fileName,
        parents: [args.parentFolderId],
      },
      fields: 'id',
      supportsAllDrives: true,
    });
    if (copyRes.data.id) {
      return copyRes.data.id;
    }
  } catch (copyErr) {
    console.warn('Drive copy failed, trying export or shortcut:', copyErr);
  }

  try {
    const meta = await drive.files.get({
      fileId: args.sourceFileId,
      fields: 'mimeType, name',
      supportsAllDrives: true,
    });
    const mime = meta.data.mimeType || '';

    if (mime.startsWith('application/vnd.google-apps.')) {
      const exportMime =
        mime === 'application/vnd.google-apps.spreadsheet'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : mime === 'application/vnd.google-apps.document'
            ? 'application/pdf'
            : 'application/pdf';
      const exportRes = await drive.files.export(
        { fileId: args.sourceFileId, mimeType: exportMime },
        { responseType: 'arraybuffer' }
      );
      const buffer = Buffer.from(exportRes.data as ArrayBuffer);
      const ext =
        exportMime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ? '.xlsx' : '.pdf';
      const { Readable } = await import('stream');
      const uploadRes = await drive.files.create({
        requestBody: {
          name: `${args.fileName}${ext}`,
          parents: [args.parentFolderId],
        },
        media: { mimeType: exportMime, body: Readable.from(buffer) },
        fields: 'id',
        supportsAllDrives: true,
      });
      if (uploadRes.data.id) return uploadRes.data.id;
    }
  } catch (exportErr) {
    console.warn('Drive export upload failed:', exportErr);
  }

  const meta = await drive.files.get({
    fileId: args.sourceFileId,
    fields: 'mimeType, name',
    supportsAllDrives: true,
  });

  return createShortcut(drive, {
    targetId: args.sourceFileId,
    targetMimeType: meta.data.mimeType || 'application/octet-stream',
    parentFolderId: args.parentFolderId,
    name: args.fileName,
  });
}

async function createShortcut(
  drive: DriveV3,
  args: {
    targetId: string;
    targetMimeType: string;
    parentFolderId: string;
    name: string;
  }
): Promise<string> {
  const createRes = await drive.files.create({
    requestBody: {
      name: args.name,
      mimeType: 'application/vnd.google-apps.shortcut',
      parents: [args.parentFolderId],
      shortcutDetails: {
        targetId: args.targetId,
        targetMimeType: args.targetMimeType,
      },
    },
    fields: 'id',
    supportsAllDrives: true,
  });

  if (!createRes.data.id) {
    throw new Error('Failed to create Drive shortcut in vault');
  }

  return createRes.data.id;
}

export async function getOrEnsureFacilityVaultFolder(facility: {
  facilityId: string;
  name: string;
  clientGroupId?: any;
  clientGroupName?: string;
  driveConnection?: { folderUrl?: string; folderName?: string; isConnected?: boolean };
}): Promise<{ folderId: string; folderUrl: string }> {
  const rootFolderId = process.env.GDRIVE_FOLDER_ID || GOOGLE_DRIVE_FOLDER_ID;
  const currentUrl = facility.driveConnection?.folderUrl?.trim();

  // If already configured with a specific folder (not the root or legacy folder)
  if (
    currentUrl &&
    !currentUrl.includes(rootFolderId) &&
    !currentUrl.includes(GOOGLE_DRIVE_FOLDER_ID) &&
    !currentUrl.includes('1WFdUyzskoKDu9YRRSuxfs5eXfwy98SMp') &&
    !currentUrl.includes('1oIObLXY') &&
    !currentUrl.includes('1hzkYdbEXRvlKOhyfMp3Pc3rfijGAoimn')
  ) {
    const match = currentUrl.match(/\/folders\/([a-zA-Z0-9_-]+)/);
    return {
      folderId: match?.[1] || '',
      folderUrl: currentUrl,
    };
  }

  // Determine group identifier
  let groupName = facility.clientGroupName?.trim();
  if (!groupName && facility.clientGroupId) {
    try {
      const { ClientGroupModel } = await import('@/models/ClientGroup');
      const group = await ClientGroupModel.findById(facility.clientGroupId).lean();
      groupName = group?.code || group?.name;
    } catch {
      // ignore
    }
  }
  if (!groupName) {
    groupName = facility.name.split(' ')[0] || 'CLIENT';
  }

  const cleanGroup = groupName.replace(/\s+/g, '_').toUpperCase();
  const cleanFacility = facility.facilityId.toUpperCase();
  const facilityVaultPath = `Client_Submissions/${cleanGroup}/${cleanFacility}`;

  // Attempt to resolve or create folder via Google Drive API
  try {
    const destination = await resolveVaultWriteDestination(rootFolderId);
    if (destination) {
      const { drive, sharedDriveId } = destination;
      const folderId = await ensureFolderPath(drive, rootFolderId, facilityVaultPath, sharedDriveId);
      const folderUrl = `https://drive.google.com/drive/folders/${folderId}`;

      try {
        const { FacilityModel } = await import('@/models/Facility');
        await FacilityModel.updateOne(
          { facilityId: facility.facilityId },
          {
            $set: {
              'driveConnection.isConnected': true,
              'driveConnection.folderUrl': folderUrl,
              'driveConnection.folderName': `${facility.name} Compliance Vault`,
            },
          }
        );
      } catch (err) {
        console.warn('Failed to cache facility folder URL in DB:', err);
      }

      return { folderId, folderUrl };
    }
  } catch (err) {
    console.warn('Failed to ensure facility folder via Drive API:', err);
  }

  // Fallback: Check if there's any submitted document with vaultFolderUrl / vaultFolderPath
  try {
    const { DataRequirementModel } = await import('@/models/DataRequirement');
    const docWithLink = await DataRequirementModel.findOne({
      facilityId: facility.facilityId,
      'submittedDriveLinks.0': { $exists: true },
    }).lean();

    if (docWithLink?.submittedDriveLinks) {
      for (const link of docWithLink.submittedDriveLinks) {
        if (
          link.vaultFolderUrl &&
          !link.vaultFolderUrl.includes(rootFolderId) &&
          !link.vaultFolderUrl.includes(GOOGLE_DRIVE_FOLDER_ID)
        ) {
          return {
            folderId: link.vaultTargetFolderId || '',
            folderUrl: link.vaultFolderUrl,
          };
        }
      }
    }
  } catch (err) {
    console.warn('Fallback requirement check failed:', err);
  }

  return {
    folderId: rootFolderId,
    folderUrl: GOOGLE_DRIVE_FOLDER_URL,
  };
}
