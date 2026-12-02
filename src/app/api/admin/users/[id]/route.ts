
import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

import { connectToDatabase } from '@/lib/db';
import { getSessionFromRequest, authorizeRole } from '@/lib/auth';
import { UserModel } from '@/models/User';
import { getConsultantScope } from '@/lib/consultantAssignments';
import { ClientGroupModel } from '@/models/ClientGroup';
import { FacilityModel } from '@/models/Facility';
import { deleteClientCompany, runDirectoryDeletion } from '@/lib/deleteClientDirectory';

type Context = {
  params: Promise<{ id: string }>;
};

type AccountStatus = 'ACTIVE' | 'DISABLED' | 'LOCKED';

const VALID_STATUSES: AccountStatus[] = [
  'ACTIVE',
  'DISABLED',
  'LOCKED'
];

export async function PATCH(
  request: NextRequest,
  context: Context
) {
  const session = getSessionFromRequest(request);

  if (!authorizeRole(session, ['ADMIN'])) {
    return NextResponse.json(
      { error: 'Forbidden' },
      { status: 403 }
    );
  }

  const { id } = await context.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return NextResponse.json(
      { error: 'Invalid user ID.' },
      { status: 400 }
    );
  }

  try {
    const body = await request.json();

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Invalid request body.' },
        { status: 400 }
      );
    }

    await connectToDatabase();

    const user = await UserModel.findById(id);

    if (!user) {
      return NextResponse.json(
        { error: 'User not found.' },
        { status: 404 }
      );
    }

    // ---------------------------------------
    // UPDATE NAME
    // ---------------------------------------

    if (body.name !== undefined) {
      if (
        typeof body.name !== 'string' ||
        !body.name.trim()
      ) {
        return NextResponse.json(
          { error: 'Name is required.' },
          { status: 400 }
        );
      }

      user.name = body.name.trim();
    }

    // ---------------------------------------
    // UPDATE DESIGNATION
    // ---------------------------------------

    if (body.designation !== undefined) {
      if (typeof body.designation !== 'string') {
        return NextResponse.json(
          { error: 'Invalid designation.' },
          { status: 400 }
        );
      }

      user.designation = body.designation.trim();
    }

    // ---------------------------------------
    // UPDATE ACCOUNT STATUS
    // ---------------------------------------

    if (body.status !== undefined) {
      if (!VALID_STATUSES.includes(body.status)) {
        return NextResponse.json(
          { error: 'Invalid account status.' },
          { status: 400 }
        );
      }

      // An administrator cannot disable or lock themselves.
      if (
        session?.userId === id &&
        body.status !== 'ACTIVE'
      ) {
        return NextResponse.json(
          { error: 'You cannot disable or lock your own account.' },
          { status: 400 }
        );
      }

      // Prevent disabling or locking the last active administrator.
      if (
        user.role === 'ADMIN' &&
        body.status !== 'ACTIVE'
      ) {
        const activeAdmins = await UserModel.countDocuments({
          role: 'ADMIN',
          status: { $nin: ['DISABLED', 'LOCKED'] },
          _id: { $ne: user._id }
        });

        if (activeAdmins === 0) {
          return NextResponse.json(
            {
              error: 'Cannot disable the only active administrator.'
            },
            { status: 400 }
          );
        }
      }

      user.status = body.status as AccountStatus;
    }

    // ---------------------------------------
    // RESET PASSWORD
    // ---------------------------------------

    if (body.password !== undefined) {
      if (
        typeof body.password !== 'string' ||
        body.password.length < 12 ||
        body.password.length > 128
      ) {
        return NextResponse.json(
          {
            error: 'Password must be between 12 and 128 characters.'
          },
          { status: 400 }
        );
      }

      user.passwordHash = await bcrypt.hash(
        body.password,
        12
      );

      user.passwordChangedAt = new Date();
      user.mustChangePassword = true;
    }

    // ---------------------------------------
    // UPDATE CONSULTANT CLIENT ASSIGNMENTS
    // ---------------------------------------

    if (body.authorizedFacilityIds !== undefined) {
      return NextResponse.json({ error: 'Assign consultants at the client company level.' }, { status: 400 });
    }
    if (body.clientGroupIds !== undefined) {
      if (user.role !== 'CONSULTANT' || !Array.isArray(body.clientGroupIds)) {
        return NextResponse.json({ error: 'Select valid client companies for a consultant.' }, { status: 400 });
      }
      const requestedIds = new Set<unknown>(body.clientGroupIds);
      const groupIds = [...requestedIds].filter((id): id is string => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id));
      if (groupIds.length !== requestedIds.size ||
          await ClientGroupModel.countDocuments({ _id: { $in: groupIds } }) !== groupIds.length) {
        return NextResponse.json({ error: 'Select valid client companies.' }, { status: 400 });
      }
      const current = await getConsultantScope(String(user._id));
      if (current.clientGroupIds.some((id) => !groupIds.includes(id))) {
        return NextResponse.json({ error: 'To remove a company, assign it to another consultant from its company page.' }, { status: 409 });
      }
      const addedIds = groupIds.filter((id) => !current.clientGroupIds.includes(id));
      await ClientGroupModel.updateMany({ _id: { $in: addedIds } }, { $set: { assignedConsultantId: user._id } });
    }

    // ---------------------------------------
    // SAVE USER
    // ---------------------------------------

    await user.save();

    return NextResponse.json({
      success: true,
      message: 'User updated successfully.',
      data: {
        _id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        designation: user.designation,
        clientGroupId: user.clientGroupId?.toString(),
        authorizedFacilityIds:
          user.authorizedFacilityIds || [],
        mustChangePassword: user.mustChangePassword
      }
    });

  } catch (error) {
    console.error('Admin user update failed:', error);

    return NextResponse.json(
      { error: 'Unable to update user.' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/admin/users/:id
 *
 * ADMIN only.
 *
 * Prevents:
 * - Deleting yourself
 * - Deleting the last active administrator
 *
 * Also removes consultant facility assignment references.
 */
export async function DELETE(
  request: NextRequest,
  context: Context
) {
  const session = getSessionFromRequest(request);

  if (!authorizeRole(session, ['ADMIN'])) {
    return NextResponse.json(
      { error: 'Forbidden' },
      { status: 403 }
    );
  }

  const { id } = await context.params;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return NextResponse.json(
      { error: 'Invalid user ID.' },
      { status: 400 }
    );
  }

  if (session?.userId === id) {
    return NextResponse.json(
      { error: 'You cannot delete your own account.' },
      { status: 400 }
    );
  }

  try {
    await connectToDatabase();

    const user = await UserModel.findById(id);

    if (!user) {
      return NextResponse.json(
        { error: 'User not found.' },
        { status: 404 }
      );
    }

    // Protect the last active administrator.
    if (user.role === 'ADMIN') {
      const activeAdmins = await UserModel.countDocuments({
        role: 'ADMIN',
        status: { $nin: ['DISABLED', 'LOCKED'] }
      });

      const targetIsActive =
        user.status !== 'DISABLED' &&
        user.status !== 'LOCKED';

      if (targetIsActive && activeAdmins <= 1) {
        return NextResponse.json(
          {
            error: 'Cannot delete the only active administrator.'
          },
          { status: 400 }
        );
      }
    }

    let companyDeleted = false;
    if (user.role === 'CLIENT' && user.clientGroupId) {
      companyDeleted = await runDirectoryDeletion(async (session) => {
        const deleted = await deleteClientCompany(String(user.clientGroupId), session);
        if (!deleted) await UserModel.deleteOne({ _id: user._id }, { session });
        return deleted;
      });
    } else if (user.role === 'CONSULTANT') {
      if (await ClientGroupModel.exists({ assignedConsultantId: user._id })) {
        return NextResponse.json({ error: 'Reassign this consultant’s client companies before deleting the account.' }, { status: 409 });
      }
      await runDirectoryDeletion(async (session) => {
        await FacilityModel.updateMany({ assignedConsultantId: user._id }, { $unset: { assignedConsultantId: 1 } }, { session });
        await FacilityModel.updateMany({ assignedReviewerId: user._id }, { $unset: { assignedReviewerId: 1 } }, { session });
        await UserModel.deleteOne({ _id: user._id }, { session });
      });
    } else {
      await user.deleteOne();
    }

    // Clean up client group and associated facility data if deleting a CLIENT user
    if (user.role === 'CLIENT') {
      const { ClientGroupModel } = await import('@/models/ClientGroup');
      const { ComplianceApplicabilityModel } = await import('@/models/ComplianceApplicability');
      const { AssessmentModel } = await import('@/models/Assessment');
      const { DataRequirementModel } = await import('@/models/DataRequirement');
      const { RegulatorySubmissionModel } = await import('@/models/RegulatorySubmission');

      let targetGroupId = user.clientGroupId;
      if (!targetGroupId) {
        const matchingGroup = await ClientGroupModel.findOne({
          $or: [
            { 'contactPerson.email': user.email },
            { contactEmail: user.email },
          ],
        });
        if (matchingGroup) {
          targetGroupId = matchingGroup._id;
        }
      }

      if (targetGroupId) {
        // Check if any other user belongs to this client group
        const otherUsersInGroup = await UserModel.countDocuments({
          clientGroupId: targetGroupId,
          _id: { $ne: user._id },
        });

        if (otherUsersInGroup === 0) {
          // No other users belong to this client company.
          // Delete all facilities (units) under this client company and associated records
          const facilities = await FacilityModel.find({ clientGroupId: targetGroupId }).select('facilityId').lean();
          const facilityIds = facilities.map((f) => f.facilityId);

          if (facilityIds.length > 0) {
            await FacilityModel.deleteMany({ clientGroupId: targetGroupId });
            await ComplianceApplicabilityModel.deleteMany({ facilityId: { $in: facilityIds } });
            await AssessmentModel.deleteMany({ facilityId: { $in: facilityIds } });
            await DataRequirementModel.deleteMany({ facilityId: { $in: facilityIds } });
            await RegulatorySubmissionModel.deleteMany({ facilityId: { $in: facilityIds } });
            await UserModel.updateMany({}, { $pull: { authorizedFacilityIds: { $in: facilityIds } } });
          }

          // Remove the client group from consultants' clientGroupIds
          await UserModel.updateMany({}, { $pull: { clientGroupIds: targetGroupId } });

          // Delete the client company from ClientGroupModel
          await ClientGroupModel.deleteOne({ _id: targetGroupId });
        }
      }
    }

    await user.deleteOne();

    return NextResponse.json({
      success: true,
      message: companyDeleted ? 'Client company and its facilities deleted.' : 'User deleted successfully.'
    });

  } catch (error) {
    console.error('Admin user deletion failed:', error);

    return NextResponse.json(
      { error: 'Unable to delete user.' },
      { status: 500 }
    );
  }
}
