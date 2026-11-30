import mongoose from 'mongoose';
import { FacilityModel } from '@/models/Facility';
import { ClientGroupModel } from '@/models/ClientGroup';

/**
 * Resolve every active facility belonging to a client company.
 * Older installations may store the clientGroupId in the session as either
 * a Mongo ObjectId or the company's short code (for example, TRIDENT).
 */
export async function getClientFacilityIds(clientGroupId?: string | null): Promise<string[]> {
  if (!clientGroupId) return [];

  let groupRef = clientGroupId.toLowerCase();
  if (!mongoose.Types.ObjectId.isValid(clientGroupId)) {
    const group = await ClientGroupModel.findOne({
      code: clientGroupId.trim().toUpperCase(),
    }).select('_id').lean();
    if (!group?._id) return [];
    groupRef = String(group._id);
  }

  const byGroup = await getClientFacilityIdsByGroup([groupRef]);
  return byGroup.get(groupRef) ?? [];
}

export async function getClientFacilityIdsByGroup(clientGroupIds: string[]): Promise<Map<string, string[]>> {
  if (!clientGroupIds.length) return new Map();

  const facilities = await FacilityModel.find({
    clientGroupId: { $in: clientGroupIds },
    status: { $ne: 'INACTIVE' },
  }).select('clientGroupId facilityId').sort({ facilityId: 1 }).lean();

  const byGroup = new Map<string, string[]>();
  for (const facility of facilities) {
    const groupId = String(facility.clientGroupId);
    const ids = byGroup.get(groupId) ?? [];
    ids.push(facility.facilityId.toUpperCase());
    byGroup.set(groupId, ids);
  }
  return byGroup;
}
