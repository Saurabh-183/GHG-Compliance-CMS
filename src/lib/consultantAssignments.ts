import { ClientGroupModel } from '@/models/ClientGroup';
import { FacilityModel } from '@/models/Facility';
import { UserModel, type UserStatus } from '@/models/User';
import { isMongoObjectId } from '@/lib/db';
import { Types } from 'mongoose';

const inactiveStatuses: UserStatus[] = ['DISABLED', 'LOCKED'];

export async function findAssignableConsultant(id: unknown) {
  if (typeof id !== 'string' || !isMongoObjectId(id)) return null;
  return UserModel.findOne({ role: 'CONSULTANT', status: { $nin: inactiveStatuses }, _id: id })
    .select('_id name').lean();
}

export async function getConsultantScope(userId: string) {
  if (!isMongoObjectId(userId)) return { clientGroupIds: [], authorizedFacilityIds: [] };
  const groups = await ClientGroupModel.find({ assignedConsultantId: new Types.ObjectId(userId) }).select('_id').lean();
  const clientGroupIds = groups.map((group) => String(group._id));
  if (!clientGroupIds.length) return { clientGroupIds, authorizedFacilityIds: [] };
  const facilities = await FacilityModel.find({ clientGroupId: { $in: clientGroupIds } }).select('facilityId').lean();
  return { clientGroupIds, authorizedFacilityIds: facilities.map((facility) => facility.facilityId.toUpperCase()) };
}
